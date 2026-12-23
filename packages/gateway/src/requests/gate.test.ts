import { nook, ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";

import type { BoundRole } from "../authorization/effectivePermissions";
import type { OwnerStore } from "../ownership/defineOwnerStore";
import type { Structure } from "../structure/defineStructure";

import { createComposedAuthorizer } from "../authorization/authorizer";
import { workspaces } from "../composition/composition.testUtils";
import { type AdmissionCheck, type Notice, defineThresholdModule } from "../composition/defineThresholdModule";
import { gatewayTables } from "../database/gatewayTables";
import { createKey } from "../identity/keyFormat";
import { createTestDb } from "../testing/testDb.testUtils";
import { createGate } from "./gate";

const { plaintext: key } = createKey();
const workspaceId = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const workspace = { id: workspaceId, kind: "workspace" } as const;
const notice = { code: "trial", severity: "info" } satisfies Notice;
const call = {
  action: "pages.read",
  actionClass: "read",
  credential: key,
  now: new Date("2026-01-01T00:00:00Z"),
  policy: { permission: "pages:read" },
  target: `workspace:${workspaceId}`
} as const;
const reader = { permissions: ["pages:read"], scope: workspace } satisfies BoundRole;

// The resolver and the owner store each send one statement, so the statement count shows which of them ran.
const createFixture = ({
  admits = true,
  boundRoles = [],
  known = true,
  owner = null
}: {
  admits?: boolean;
  boundRoles?: readonly BoundRole[];
  known?: boolean;
  owner?: "user:1" | null;
} = {}) => {
  const { db, queries } = createTestDb({
    rows: known ? [{ boundRoles, ownsInstance: false, subject: "user:1" }] : []
  });
  const steps: string[] = [];
  const resolve = vi.fn<(typeof workspaces)["resolve"]>(async (args) => {
    steps.push("resolve");
    await gatewayTables(args.db).selectFrom("scope_kinds").select("name").execute();

    return workspaces.resolve(args);
  });
  const ownerOf = vi.fn<OwnerStore["ownerOf"]>(async (args) => {
    steps.push("authorize");
    await gatewayTables(args.db).selectFrom("instance_owner").select("subject").execute();

    return owner;
  });
  const admission = vi.fn<AdmissionCheck>(async () => {
    steps.push("admission");

    return admits ? ok({ notices: [notice] }) : nook({ notices: [notice], reason: "suspended" });
  });
  const pages = defineThresholdModule({
    admission,
    name: "pages",
    owners: { workspace: { ownedBy: async () => [], ownerOf, transfer: async () => ok() } },
    permissions: { "pages:read": ["instance", "workspace"] },
    scopeKinds: ["instance", "workspace"]
  });
  const structure = {
    ...workspaces,
    defaultScope: { kind: "instance" },
    resolve
  } satisfies Structure<unknown, "instance" | "workspace">;
  const composition = { modules: [pages], structure };
  const gate = createGate({ authorizer: createComposedAuthorizer({ composition, db }), composition, db });

  return { admission, gate, ownerOf, queries, resolve, steps };
};

describe("createGate", () => {
  it("passes a key whose role allows it with the caller statement and resolve", async () => {
    const { gate, queries, steps } = createFixture({ boundRoles: [reader] });

    expect(await gate(call)).toStrictEqual({
      caller: { boundRoles: [reader], ownsInstance: false, subject: "user:1" },
      notices: [notice],
      ok: true,
      principal: "user:1",
      resolution: {
        chain: [workspace, { kind: "instance" }],
        target: { kind: "tenant", tenant: { workspaceId } }
      }
    });
    expect(queries).toHaveLength(2);
    expect(steps).toStrictEqual(["resolve", "admission"]);
  });

  it("authorizes after resolving the target and before admission", async () => {
    const { gate, steps } = createFixture({ owner: "user:1" });

    expect(await gate(call)).toMatchObject({ ok: true });
    expect(steps).toStrictEqual(["resolve", "authorize", "admission"]);
  });

  it.each([
    { credential: null, known: true },
    { credential: "th_sk_short", known: true },
    // Unknown, revoked and expired keys match no row.
    { credential: key, known: false }
  ])("tells a caller nothing about the target without a live key: %o", async ({ credential, known }) => {
    const { gate, resolve, steps } = createFixture({ known });

    expect(await gate({ ...call, credential, target: "nonsense" })).toStrictEqual({
      code: "unauthenticated",
      ok: false
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(steps).toStrictEqual([]);
  });

  it.each([
    { code: "target_invalid", target: "" },
    { code: "target_invalid", target: "workspace" },
    { code: "scope_unavailable", target: `region:${workspaceId}` }
  ])("refuses $target with $code and never falls back to the default", async ({ code, target }) => {
    const { gate, queries, steps } = createFixture({ boundRoles: [reader] });

    expect(await gate({ ...call, target })).toStrictEqual({ code, ok: false });
    expect(queries).toHaveLength(1);
    expect(steps).toStrictEqual([]);
  });

  it("takes the default scope when there is no target", async () => {
    const { gate } = createFixture({
      boundRoles: [{ permissions: ["pages:read"], scope: { kind: "instance" } }]
    });

    expect(await gate({ ...call, target: null })).toMatchObject({
      resolution: { chain: [{ kind: "instance" }] }
    });
  });

  it("refuses a missing target when the structure has no default scope", async () => {
    const { db } = createTestDb({ rows: [{ boundRoles: [], ownsInstance: false, subject: "user:1" }] });
    const composition = { modules: [], structure: workspaces };
    const gate = createGate({ authorizer: createComposedAuthorizer({ composition, db }), composition, db });

    expect(await gate({ ...call, target: null })).toStrictEqual({ code: "target_missing", ok: false });
  });

  it("refuses an id the structure cannot resolve and goes no further", async () => {
    const { gate, steps } = createFixture({ boundRoles: [reader] });

    expect(await gate({ ...call, target: "workspace:constructor" })).toStrictEqual({
      code: "scope_unavailable",
      ok: false
    });
    expect(steps).toStrictEqual(["resolve"]);
  });

  it.each([{ policy: call.policy }, { policy: { list: true } as const }])(
    "forbids a stranger below the instance and runs no admission check: %o",
    async ({ policy }) => {
      const { admission, gate } = createFixture({ admits: false });

      expect(await gate({ ...call, policy })).toStrictEqual({ code: "forbidden", ok: false });
      expect(admission).not.toHaveBeenCalled();
    }
  );

  it("passes an open policy on a binding in the chain without an owner lookup", async () => {
    const { gate, ownerOf } = createFixture({ boundRoles: [{ permissions: [], scope: workspace }] });

    expect(await gate({ ...call, policy: { list: true } })).toMatchObject({ ok: true });
    expect(ownerOf).not.toHaveBeenCalled();
  });

  it("refuses with the reason and notices of the admission check", async () => {
    const { gate } = createFixture({ admits: false, boundRoles: [reader] });

    expect(await gate(call)).toStrictEqual({
      code: "admission_denied",
      notices: [notice],
      ok: false,
      reason: "suspended"
    });
  });
});
