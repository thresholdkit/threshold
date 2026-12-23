import { nook, ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";

import type { BoundRole } from "../authorization/effectivePermissions";
import type { OwnerStore } from "../ownership/defineOwnerStore";
import type { Structure } from "../structure/defineStructure";

import { defineComposedAuthorizer } from "../authorization/authorizer";
import { workspaces } from "../composition/composition.testUtils";
import { type AdmissionCheck, type Notice, defineThresholdModule } from "../composition/defineThresholdModule";
import { gatewayTables } from "../database/gatewayTables";
import { createKey } from "../identity/keyFormat";
import { createTestDb } from "../testing/testDb.testUtils";
import { defineGate } from "./gate";

const { plaintext: key } = createKey();
const workspaceId = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const workspace = { id: workspaceId, kind: "workspace" } as const;
const notice = { code: "trial", severity: "info" } satisfies Notice;
const operation = {
  actionClass: "read",
  bind: () => "bound",
  policy: { permission: "pages:read" }
} as const;
const openOperation = { ...operation, policy: { list: true } } as const;
const call = {
  action: "pages.read",
  credential: key,
  now: new Date("2026-01-01T00:00:00Z"),
  operation,
  target: `workspace:${workspaceId}`
} as const;
const reader = { ownerScope: null, permissions: ["pages:read"], scope: workspace } satisfies BoundRole;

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
    owners: {
      workspace: { ownedBy: async () => [], ownerOf, transfer: async () => ok(), transferAll: async () => [] }
    },
    permissions: { "pages:read": ["instance", "workspace"] },
    scopeKinds: ["instance", "workspace"]
  });
  const structure = {
    ...workspaces,
    defaultScope: { kind: "instance" },
    resolve
  } satisfies Structure<unknown, "instance" | "workspace">;
  const composition = { modules: [pages], structure };
  const gate = defineGate({ authorizer: defineComposedAuthorizer({ composition, db }), composition, db });

  return { admission, gate, ownerOf, queries, resolve, steps };
};

describe("defineGate", () => {
  it("passes a key whose role allows it with the caller statement and resolve", async () => {
    const { gate, queries, steps } = createFixture({ boundRoles: [reader] });

    expect(await gate(call)).toStrictEqual({
      access: expect.any(Function),
      bound: "bound",
      caller: { boundRoles: [reader], ownsInstance: false, subject: "user:1" },
      notices: [notice],
      ok: true,
      principal: "user:1",
      recheck: expect.any(Function),
      resolution: {
        chain: [workspace, { kind: "instance" }],
        target: { kind: "tenant", tenant: { workspaceId } }
      }
    });
    expect(queries).toHaveLength(2);
    expect(steps).toStrictEqual(["resolve", "admission"]);
  });

  it("passes the recheck while the work still binds the same thing", async () => {
    const { gate } = createFixture({ boundRoles: [reader] });
    // An action binds its own definition, which holds functions.
    const definition = { run: () => null };

    const passed = await gate({ ...call, operation: { ...operation, bind: () => definition } });

    expect(passed.ok && (await passed.recheck())).toBe(true);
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
      boundRoles: [{ ownerScope: null, permissions: ["pages:read"], scope: { kind: "instance" } }]
    });

    expect(await gate({ ...call, target: null })).toMatchObject({
      resolution: { chain: [{ kind: "instance" }] }
    });
  });

  it("refuses a missing target when the structure has no default scope", async () => {
    const { db } = createTestDb({ rows: [{ boundRoles: [], ownsInstance: false, subject: "user:1" }] });
    const composition = { modules: [], structure: workspaces };
    const gate = defineGate({ authorizer: defineComposedAuthorizer({ composition, db }), composition, db });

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

  it.each([{ asked: operation }, { asked: openOperation }])(
    "forbids a stranger below the instance and runs no admission check: $asked.policy",
    async ({ asked }) => {
      const { admission, gate } = createFixture({ admits: false });

      expect(await gate({ ...call, operation: asked })).toStrictEqual({ code: "forbidden", ok: false });
      expect(admission).not.toHaveBeenCalled();
    }
  );

  it("passes an open policy on a binding in the chain without an owner lookup", async () => {
    const { gate, ownerOf } = createFixture({
      boundRoles: [{ ownerScope: null, permissions: [], scope: workspace }]
    });

    expect(await gate({ ...call, operation: openOperation })).toMatchObject({ ok: true });
    expect(ownerOf).not.toHaveBeenCalled();
  });

  it("names an unknown action only to a known caller, and reads no target", async () => {
    const known = createFixture();
    const unknown = createFixture({ known: false });
    const nothing = { ...call, operation: null, target: "nonsense" };

    expect(await known.gate(nothing)).toStrictEqual({ code: "unknown_action", ok: false });
    expect(await unknown.gate(nothing)).toStrictEqual({ code: "unauthenticated", ok: false });
    expect(known.steps).toStrictEqual([]);
  });

  it("asks for a tenant only of an authorized caller, and before any admission check", async () => {
    const needsTenant = { ...operation, bind: () => null };
    const stranger = createFixture();
    const allowed = createFixture({ boundRoles: [reader] });

    expect(await stranger.gate({ ...call, operation: needsTenant })).toStrictEqual({ code: "forbidden", ok: false });
    expect(await allowed.gate({ ...call, operation: needsTenant })).toStrictEqual({
      code: "tenant_required",
      ok: false
    });
    expect(allowed.admission).not.toHaveBeenCalled();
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
