import type { ApplyMessage, ApplyRequest } from "@thresholdkit/migration-protocol";

import { type EngineStorage, type RunCommand, catalogCommands, defineEngine } from "@thresholdkit/engine";
import { nook, ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import type { BoundRole } from "../authorization/effectivePermissions";
import type { OwnerStore } from "../ownership/defineOwnerStore";

import { defineComposedAuthorizer } from "../authorization/authorizer";
import { workspaceTenancy, workspaces } from "../composition/composition.testUtils";
import { type ActionContext, defineAction } from "../composition/defineAction";
import { type AdmissionCheck, type Notice, defineThresholdModule } from "../composition/defineThresholdModule";
import { createKey } from "../identity/keyFormat";
import { createTestDb } from "../testing/testDb.testUtils";
import { defineDoor } from "./defineDoor";

vi.mock(import("../authorization/authorizer"), { spy: true });

type TenantRef = z.output<typeof workspaceTenancy.schema>;

const CHECKSUM_LENGTH = 64;
const { plaintext: key } = createKey();
const workspaceId = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const otherWorkspaceId = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const workspace = { id: workspaceId, kind: "workspace" } as const;
const notice = { code: "trial", severity: "info" } satisfies Notice;
const member = {
  ownerScope: null,
  permissions: ["pages:read", "catalog:read", "catalog:migrate"],
  scope: workspace
} satisfies BoundRole;
const atInstance = { ...member, scope: { kind: "instance" } } satisfies BoundRole;
const call = { credential: key, requestId: "request-1", target: `workspace:${workspaceId}` };
const request = {
  dryRun: false,
  expectedHeadVersion: null,
  files: [{ checksum: "a".repeat(CHECKSUM_LENGTH), migration: "001-first", ops: [] }]
} satisfies ApplyRequest;

const createFixture = ({
  admits = true,
  boundRoles = [member]
}: { admits?: boolean; boundRoles?: BoundRole[] } = {}) => {
  const callerRow = { boundRoles, live: ["key:k1"], lockedIds: ["k1"], ownsInstance: false, subject: "key:k1" };
  // The database answers with these rows at the time of each statement, so a test can change them between two.
  const rows: object[] = [callerRow];
  const { db, queries } = createTestDb({ rows });
  const steps: string[] = [];
  const admission = vi.fn<AdmissionCheck>(async () => {
    steps.push("admission");

    return admits ? ok({ notices: [notice] }) : nook({ notices: [notice], reason: "suspended" });
  });
  const ownedBy = vi.fn<OwnerStore["ownedBy"]>(async () => [workspaceId]);
  const ownerOf = vi.fn<OwnerStore["ownerOf"]>(async () => null);
  const transfer = vi.fn<OwnerStore["transfer"]>(async () => ok());
  const contexts: ActionContext[] = [];
  const read = defineAction({
    class: "read",
    input: z.object({
      name: z.string().transform((name) => {
        steps.push("parse");

        return name;
      })
    }),
    output: z.string(),
    policy: { permission: "pages:read" },
    run: async ({ context, input }) => {
      contexts.push(context);

      return input.name === "taken" ? nook({ code: "conflict" }) : ok({ output: input.name });
    }
  });
  const pages = defineThresholdModule({
    actions: { "pages.read": read },
    admission,
    name: "pages",
    owners: { workspace: { ownedBy, ownerOf, transfer, transferAll: async () => [] } },
    permissions: { "pages:read": ["instance", "workspace"] },
    scopeKinds: ["instance", "workspace"]
  });
  const resolve = vi.fn(workspaces.resolve);
  const tenantScoped = vi.fn(async () => ok({ ledger: [] }));
  const { engine, issue } = defineEngine<TenantRef>({
    instanceGate: { tryShared: async () => true },
    storage: { tenantScoped: tenantScoped as unknown as EngineStorage<TenantRef>["tenantScoped"] }
  });
  const messages = (async function* messages(): AsyncGenerator<ApplyMessage> {})();
  const apply = vi.spyOn(engine, "apply").mockReturnValue(messages);
  const door = defineDoor({
    composition: { modules: [pages], structure: { ...workspaces, resolve }, tenancy: workspaceTenancy },
    db,
    engine,
    issue
  });

  return {
    admission,
    apply,
    callerRow,
    contexts,
    door,
    messages,
    ownedBy,
    ownerOf,
    queries,
    resolve,
    rows,
    steps,
    tenantScoped,
    transfer
  };
};

const act = { ...call, action: "pages.read", input: { name: "home" } };
const ledger = { ...call, command: { type: catalogCommands.ledger } };

const applied = async (fixture: ReturnType<typeof createFixture>) => {
  await fixture.door.apply({ ...call, input: request, signal: new AbortController().signal });
  const [guard] = fixture.apply.mock.calls.map(([args]) => args.guard);

  if (guard === undefined) {
    throw new Error("The apply did not reach the engine.");
  }

  return guard;
};

describe("defineDoor", () => {
  it("answers an action with the notices and the result, and nothing about the caller", async () => {
    const { door, queries } = createFixture();

    expect(await door.act(act)).toStrictEqual({ notices: [notice], ok: true, result: { ok: true, output: "home" } });
    expect(queries).toHaveLength(1);
  });

  it("runs the gateway's own role actions under their policies", async () => {
    const manager = { ...atInstance, permissions: ["roles:manage"] };
    const remove = { ...call, action: "roles.delete", input: {}, target: "instance" };

    expect(await createFixture().door.act(remove)).toStrictEqual({ code: "forbidden", ok: false });
    expect(await createFixture({ boundRoles: [manager] }).door.act(remove)).toStrictEqual({
      notices: [notice],
      ok: true,
      result: { code: "invalid_input", ok: false }
    });
  });

  it("parses input only after admission", async () => {
    const admitted = createFixture();
    const refused = createFixture({ admits: false });

    await admitted.door.act(act);

    expect(await refused.door.act({ ...act, input: "nonsense" })).toStrictEqual({
      code: "admission_denied",
      notices: [notice],
      ok: false,
      reason: "suspended"
    });
    expect(admitted.steps).toStrictEqual(["admission", "parse"]);
    expect(refused.steps).toStrictEqual(["admission"]);
  });

  it.each([
    { code: "invalid_input", input: {} },
    { code: "conflict", input: { name: "taken" } }
  ])("keeps the notices when an action fails with $code", async ({ code, input }) => {
    const { door } = createFixture();

    expect(await door.act({ ...act, input })).toStrictEqual({
      notices: [notice],
      ok: true,
      result: { code, ok: false }
    });
  });

  it.each(["pages.write", "constructor", "__proto__", "toString", catalogCommands.ledger])(
    "does not know the action %s",
    async (action) => {
      const { door, resolve } = createFixture();

      expect(await door.act({ ...act, action })).toStrictEqual({ code: "unknown_action", ok: false });
      expect(await door.act({ ...act, action, credential: null })).toStrictEqual({
        code: "unauthenticated",
        ok: false
      });
      expect(resolve).not.toHaveBeenCalled();
    }
  );

  it.each([catalogCommands.apply, "constructor", "__proto__"])("does not run a command of type %s", async (type) => {
    const { door, tenantScoped } = createFixture();
    // Only an untyped caller can send this.
    const command = { type } as unknown as RunCommand;

    expect(await door.run({ ...call, command })).toStrictEqual({ code: "unknown_action", ok: false });
    expect(tenantScoped).not.toHaveBeenCalled();
  });

  it("runs a command for the tenant of the resolved target", async () => {
    const { door, tenantScoped } = createFixture();

    const target = `workspace:${workspaceId.toUpperCase()}`;

    expect(await door.run({ ...ledger, target })).toStrictEqual({
      notices: [notice],
      ok: true,
      result: { ledger: [], ok: true }
    });
    expect(tenantScoped).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ tenant: { workspaceId } }));
  });

  it("refuses a command on a target without a tenant, after authorization and before admission", async () => {
    const stranger = createFixture({ boundRoles: [] });
    const allowed = createFixture({ boundRoles: [atInstance] });
    const onInstance = { ...ledger, target: "instance" };

    expect(await stranger.door.run(onInstance)).toStrictEqual({ code: "forbidden", ok: false });
    expect(await allowed.door.run(onInstance)).toStrictEqual({ code: "tenant_required", ok: false });
    expect(allowed.admission).not.toHaveBeenCalled();
    expect(allowed.tenantScoped).not.toHaveBeenCalled();
  });

  it("hands an apply to the engine for the caller and the tenant of the target", async () => {
    const { apply, door, messages } = createFixture();
    const { signal } = new AbortController();

    expect(await door.apply({ ...call, input: request, signal })).toStrictEqual({
      notices: [notice],
      ok: true,
      result: { messages, ok: true }
    });
    expect(apply).toHaveBeenCalledExactlyOnceWith({
      call: {
        actor: "key:k1",
        command: { request, type: catalogCommands.apply },
        requestId: "request-1",
        tenant: { workspaceId }
      },
      guard: { recheck: expect.any(Function) },
      signal
    });
  });

  it("keeps the notices when the apply input is invalid", async () => {
    const { apply, door } = createFixture();
    const { signal } = new AbortController();

    expect(await door.apply({ ...call, input: { dryRun: false }, signal })).toStrictEqual({
      notices: [notice],
      ok: true,
      result: { code: "invalid_input", ok: false }
    });
    expect(apply).not.toHaveBeenCalled();
  });

  it("rechecks an apply from the credential on", async () => {
    const fixture = createFixture();
    const guard = await applied(fixture);

    expect(fixture.queries).toHaveLength(1);
    expect(await guard.recheck()).toBe(true);
    expect(fixture.queries).toHaveLength(2);
    expect(fixture.resolve).toHaveBeenCalledTimes(2);
    expect(fixture.admission).toHaveBeenCalledTimes(1);
  });

  it("fails the recheck once the key is revoked", async () => {
    const fixture = createFixture();
    const guard = await applied(fixture);

    fixture.rows.splice(0);

    expect(await guard.recheck()).toBe(false);
  });

  it("fails the recheck once the binding is removed", async () => {
    const fixture = createFixture();
    const guard = await applied(fixture);

    fixture.rows.splice(0, 1, { ...fixture.callerRow, boundRoles: [] });

    expect(await guard.recheck()).toBe(false);
  });

  it("fails the recheck once the scope no longer resolves", async () => {
    const fixture = createFixture();
    const guard = await applied(fixture);

    fixture.resolve.mockResolvedValue(nook({ code: "scope_unavailable" }));

    expect(await guard.recheck()).toBe(false);
  });

  it("fails the recheck once the caller loses ownership", async () => {
    const fixture = createFixture({ boundRoles: [] });
    fixture.ownerOf.mockResolvedValue("key:k1");
    const guard = await applied(fixture);

    fixture.ownerOf.mockResolvedValue(null);

    expect(await guard.recheck()).toBe(false);
  });

  it("fails the recheck once the scope has moved to another tenant", async () => {
    const fixture = createFixture({ boundRoles: [atInstance] });
    const guard = await applied(fixture);
    const moved = workspaceTenancy.schema.parse({ workspaceId: otherWorkspaceId });

    fixture.resolve.mockResolvedValue(
      ok({ resolution: { chain: [workspace, { kind: "instance" }], target: { kind: "tenant", tenant: moved } } })
    );

    expect(await guard.recheck()).toBe(false);
  });

  it("asks the owner stores only when an action reads the owned scopes, and once per request", async () => {
    const { contexts, door, ownedBy } = createFixture();

    await door.act(act);
    const [context] = contexts;
    const visibility = await context?.visibility();

    if (visibility === undefined || visibility.everything) {
      throw new Error("The caller does not own the instance.");
    }

    expect(visibility.bound).toStrictEqual([workspace]);
    expect(ownedBy).not.toHaveBeenCalled();

    expect(await visibility.owned()).toStrictEqual([workspace]);
    const again = await context?.visibility();

    expect(again === visibility).toBe(true);
    expect(await visibility.owned()).toStrictEqual([workspace]);
    expect(ownedBy).toHaveBeenCalledTimes(1);
  });

  it("lists roles without asking an owner store", async () => {
    const { admission, door, ownedBy, ownerOf, rows } = createFixture();
    // The gate has read the caller by now, so the list's own query finds no role.
    admission.mockImplementation(async () => {
      rows.splice(0);

      return ok({ notices: [] });
    });

    expect(await door.act({ ...call, action: "roles.list", input: {} })).toStrictEqual({
      notices: [],
      ok: true,
      result: { ok: true, output: { roles: [] } }
    });
    expect(ownedBy).not.toHaveBeenCalled();
    expect(ownerOf).not.toHaveBeenCalled();
  });

  it("refuses a list to a caller whose only binding names another scope's role", async () => {
    const foreign = { ...member, ownerScope: { id: otherWorkspaceId, kind: "workspace" } };
    const { door, queries } = createFixture({ boundRoles: [foreign] });

    expect(await door.act({ ...call, action: "roles.list", input: {} })).toStrictEqual({
      code: "forbidden",
      ok: false
    });
    expect(queries).toHaveLength(1);
  });

  it("computes the full access only when an action asks, and once per request", async () => {
    const { contexts, door, ownerOf } = createFixture();
    const access = { isOwner: false, permissions: new Set(member.permissions) };

    await door.act(act);
    const [context] = contexts;

    expect(ownerOf).not.toHaveBeenCalled();
    expect(await context?.access()).toStrictEqual(access);
    expect(await context?.access()).toStrictEqual(access);
    expect(ownerOf).toHaveBeenCalledTimes(1);
  });

  it("asks the owner stores once for an owner's grant", async () => {
    const { callerRow, door, ownerOf, rows } = createFixture({ boundRoles: [] });
    ownerOf.mockResolvedValue("key:k1");
    // Every statement answers with this row: the caller, its live key, the role to give and the new binding.
    rows.splice(0, 1, { ...callerRow, id: otherWorkspaceId, permissions: [], scopeKind: "workspace" });
    const grant = { ...call, action: "bindings.grant", input: { roleId: workspaceId, subject: "user:2" } };

    expect(await door.act(grant)).toStrictEqual({
      notices: [notice],
      ok: true,
      result: { ok: true, output: { id: otherWorkspaceId } }
    });
    expect(ownerOf).toHaveBeenCalledTimes(1);
  });

  it("answers what the caller holds at another scope, and null where no scope resolves", async () => {
    const elsewhereId = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";
    const elsewhere = { ...member, permissions: ["catalog:read"], scope: { id: elsewhereId, kind: "workspace" } };
    const { contexts, door, ownerOf } = createFixture({ boundRoles: [member, elsewhere] });
    const full = { isOwner: false, permissions: new Set(member.permissions) };

    await door.act(act);
    const [context] = contexts;

    // The target shares the answer of `access`.
    expect(await context?.accessAt(workspace)).toStrictEqual(full);
    expect(await context?.access()).toStrictEqual(full);
    expect(ownerOf).toHaveBeenCalledTimes(1);
    expect(await context?.accessAt({ id: otherWorkspaceId, kind: "workspace" })).toStrictEqual({
      isOwner: false,
      permissions: new Set()
    });
    expect(await context?.accessAt(elsewhere.scope)).toStrictEqual({
      isOwner: false,
      permissions: new Set(["catalog:read"])
    });
    expect(await context?.accessAt({ id: "gone", kind: "workspace" })).toBeNull();
    expect(await context?.accessAt({ id: workspaceId, kind: "folder" })).toBeNull();
  });

  it("checks a new owner for the caller, over the modules' owner stores", async () => {
    const { callerRow, contexts, door, ownerOf, queries, rows, transfer } = createFixture();

    await door.act(act);
    const [context] = contexts;
    // The one row answers whether the new owner is instance level, and reads the caller again.
    rows.splice(0, 1, { ...callerRow, instanceLevel: false });
    ownerOf.mockClear();
    ownerOf.mockResolvedValue("user:9");
    const transactions: unknown[] = [];
    const checked = await context?.db.transaction().execute((tx) => {
      transactions.push(tx);

      return context.checkNewOwner({ memberOf: [], owner: "key:k2", tx });
    });

    // The action's target is locked without being named in memberOf, in the transaction that was passed.
    expect(ownerOf.mock.calls.map(([args]) => args.scopeId)).toStrictEqual([workspaceId]);
    expect(ownerOf.mock.calls[0]?.[0].db).toBe(transactions[0]);
    const locks = transfer.mock.calls.map(([args]) => ({ from: args.from, scopeId: args.scopeId, to: args.to }));
    expect(locks).toStrictEqual([{ from: "user:9", scopeId: workspaceId, to: "user:9" }]);
    expect(transfer.mock.calls[0]?.[0].tx).toBe(transactions[0]);
    // The keys are locked last, and here the database answers only for the caller's.
    expect(checked).toStrictEqual({ code: "owner_inactive", ok: false });
    expect(queries.flatMap(({ parameters }) => parameters)).toContainEqual(["k1", "k2"]);
  });

  it("matches bindings against the stored id of the scope, however the request wrote it", async () => {
    const { door } = createFixture();

    expect(await door.act({ ...act, target: `workspace:${workspaceId.toUpperCase()}` })).toMatchObject({ ok: true });
  });

  it("shares one authorizer between the gate and the actions", () => {
    vi.mocked(defineComposedAuthorizer).mockClear();

    createFixture();

    expect(defineComposedAuthorizer).toHaveBeenCalledTimes(1);
  });
});
