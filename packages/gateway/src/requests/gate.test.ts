import { createCommands, nook, type Nullable, ok, type ReadonlyList } from "@thresholdkit/utilities";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { BoundRole } from "../authorization/effectivePermissions";
import type { OwnerStore } from "../ownership/defineOwnerStore";
import type { Structure } from "../structure/defineStructure";

import { defineComposedAuthorizer } from "../authorization/authorizer";
import { createPermissions } from "../authorization/createPermissions";
import { actionClasses } from "../composition/actionClasses";
import { workspaces } from "../composition/composition.testUtils";
import { type AdmissionCheck, type Notice, defineModule } from "../composition/defineModule";
import { type Caller, findCaller } from "../identity/callerReader";
import { createKey } from "../identity/keyFormat";
import { createUserSubject } from "../identity/subject";
import { createTestDb } from "../testing/testDb.testUtils";
import { defineGate } from "./gate";

// The caller is read through `findCaller`, which the integration tests prove.
vi.mock(import("../identity/callerReader"), () => ({ findCaller: vi.fn() }));

const { plaintext: key } = createKey();
const workspaceId = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const workspace = { id: workspaceId, kind: "workspace" } as const;
const pagePermissions = createPermissions("pages", ["read"]);
const pageCommands = createCommands("pages", ["read"]);
const notice = { code: "trial", severity: "info" } satisfies Notice;
const operation = {
  actionClass: actionClasses.read,
  bind: () => "bound",
  policy: { permission: pagePermissions.read }
} as const;
const openOperation = { ...operation, policy: { list: true } } as const;
const call = {
  action: pageCommands.read,
  credential: key,
  now: new Date("2026-01-01T00:00:00Z"),
  operation,
  target: `workspace:${workspaceId}`
} as const;
const reader = { ownerScope: null, permissions: [pagePermissions.read], scope: workspace } satisfies BoundRole;

const createFixture = ({
  admits = true,
  boundRoles = [],
  known = true,
  owner = null
}: {
  admits?: boolean;
  boundRoles?: ReadonlyList<BoundRole>;
  known?: boolean;
  owner?: Nullable<"user:1">;
} = {}) => {
  const { db } = createTestDb();
  const caller = { boundRoles, ownsInstance: false, subject: createUserSubject("1") } satisfies Caller;
  vi.mocked(findCaller).mockResolvedValue(known ? caller : null);
  const steps: string[] = [];
  const resolve = vi.fn<(typeof workspaces)["resolve"]>(async (args) => {
    steps.push("resolve");
    return workspaces.resolve(args);
  });
  const ownerOf = vi.fn<OwnerStore["ownerOf"]>(async () => {
    steps.push("authorize");

    return owner;
  });
  const admission = vi.fn<AdmissionCheck>(async () => {
    steps.push("admission");

    return admits ? ok({ notices: [notice] }) : nook({ notices: [notice], reason: "suspended" });
  });
  const pages = defineModule({
    admission,
    name: "pages",
    owners: {
      workspace: { ownedBy: async () => [], ownerOf, transfer: async () => ok(), transferAll: async () => [] }
    },
    permissions: { [pagePermissions.read]: ["instance", "workspace"] },
    scopeKinds: ["instance", "workspace"]
  });
  const structure = {
    ...workspaces,
    defaultScope: { kind: "instance" },
    resolve
  } satisfies Structure<unknown, "instance" | "workspace">;
  const composition = { modules: [pages], structure };
  const gate = defineGate({ authorizer: defineComposedAuthorizer({ composition, db }), composition, db });

  return { admission, db, gate, ownerOf, resolve, steps };
};

describe("defineGate", () => {
  beforeEach(() => {
    vi.mocked(findCaller).mockReset();
  });

  it("passes a key whose role allows it, after reading the caller once", async () => {
    const { db, gate, steps } = createFixture({ boundRoles: [reader] });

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
    expect(findCaller).toHaveBeenCalledExactlyOnceWith({ db, key });
    expect(steps).toStrictEqual(["resolve", "admission"]);
  });

  it("authorizes after resolving the target and before admission", async () => {
    const { gate, steps } = createFixture({ owner: "user:1" });

    expect(await gate(call)).toMatchObject({ ok: true });
    expect(steps).toStrictEqual(["resolve", "authorize", "admission"]);
  });

  it("tells a caller nothing about the target without a live key", async () => {
    const { gate, resolve, steps } = createFixture({ known: false });

    expect(await gate({ ...call, target: "nonsense" })).toStrictEqual({ code: "unauthenticated", ok: false });
    expect(resolve).not.toHaveBeenCalled();
    expect(steps).toStrictEqual([]);
  });

  it.each([
    { code: "target_invalid", target: "" },
    { code: "target_invalid", target: "workspace" },
    { code: "scope_unavailable", target: `region:${workspaceId}` }
  ])("refuses $target with $code and never falls back to the default", async ({ code, target }) => {
    const { gate, steps } = createFixture({ boundRoles: [reader] });

    expect(await gate({ ...call, target })).toStrictEqual({ code, ok: false });
    expect(steps).toStrictEqual([]);
  });

  it("takes the default scope when there is no target", async () => {
    const { gate } = createFixture({
      boundRoles: [{ ownerScope: null, permissions: [pagePermissions.read], scope: { kind: "instance" } }]
    });

    expect(await gate({ ...call, target: null })).toMatchObject({
      resolution: { chain: [{ kind: "instance" }] }
    });
  });

  it("refuses a missing target when the structure has no default scope", async () => {
    const { db } = createTestDb();
    vi.mocked(findCaller).mockResolvedValue({ boundRoles: [], ownsInstance: false, subject: createUserSubject("1") });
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
});
