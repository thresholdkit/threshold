import type { ApplyMessage, ApplyRequest } from "@thresholdkit/migration-protocol";

import { type EngineStorage, type RunCommand, catalogCommands, defineEngine } from "@thresholdkit/engine";
import { type Nullable, nook, ok, createCommands } from "@thresholdkit/utilities";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import type { BoundRole } from "../authorization/effectivePermissions";
import type { OwnerStore } from "../ownership/defineOwnerStore";

import { accessErrors } from "../access/accessErrors";
import { createPermissions } from "../authorization/createPermissions";
import { accessPermissions } from "../authorization/permissions";
import { actionClasses } from "../composition/actionClasses";
import { workspaceTenancy, workspaces } from "../composition/composition.testUtils";
import { createRouter } from "../composition/createRouter";
import { type ActionContext, actionErrors, defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { defineComposition } from "../composition/defineComposition";
import { type AdmissionCheck, type Notice, defineModule } from "../composition/defineModule";
import { type Caller, findCaller } from "../identity/callerReader";
import { createKey } from "../identity/keyFormat";
import { createKeySubject } from "../identity/subject";
import { accessActions } from "../testing/accessActions.testUtils";
import { createTestDb } from "../testing/testDb.testUtils";
import { defineDoor, type DoorInput } from "./defineDoor";

// The caller is read through `findCaller`, which the integration tests prove.
vi.mock(import("../identity/callerReader"), () => ({ findCaller: vi.fn() }));

type TenantRef = z.output<typeof workspaceTenancy.schema>;

const pagePermissions = createPermissions("pages", ["read"]);
const pageCommands = createCommands("pages", ["read"]);

const CHECKSUM_LENGTH = 64;
const { plaintext: key } = createKey();
const workspaceId = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const otherWorkspaceId = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const workspace = { id: workspaceId, kind: "workspace" } as const;
const notice = { code: "trial", severity: "info" } satisfies Notice;
const member = {
  ownerScope: null,
  permissions: [pagePermissions.read, accessPermissions.catalogRead, accessPermissions.catalogMigrate],
  scope: workspace
} satisfies BoundRole;
const atInstance = { ...member, scope: { kind: "instance" } } satisfies BoundRole;
const call = { credential: key, requestId: "request-1", target: `workspace:${workspaceId}` };
const request = {
  dryRun: false,
  expectedHeadVersion: null,
  files: [
    { agreement: "a".repeat(CHECKSUM_LENGTH), checksum: "a".repeat(CHECKSUM_LENGTH), migration: "001-first", ops: [] }
  ]
} satisfies ApplyRequest;

type Ask = {
  credential?: null;
  door: ReturnType<typeof createFixture>["door"];
  input: () => Promise<DoorInput<object>>;
  target?: string;
};

const callers = new WeakMap<object, Nullable<Caller>>();

const createFixture = ({
  admits = true,
  boundRoles = [member]
}: { admits?: boolean; boundRoles?: BoundRole[] } = {}) => {
  const { db } = createTestDb();
  const caller = { boundRoles, ownsInstance: false, subject: createKeySubject("k1") } satisfies Caller;
  // Kept per database, so two fixtures of one test answer for themselves. A test changes what is found through it.
  callers.set(db, caller);
  const steps: string[] = [];
  const admission = vi.fn<AdmissionCheck>(async () => {
    steps.push("admission");

    return admits ? ok({ notices: [notice] }) : nook({ notices: [notice], reason: "suspended" });
  });
  const ownedBy = vi.fn<OwnerStore["ownedBy"]>(async () => [workspaceId]);
  const ownerOf = vi.fn<OwnerStore["ownerOf"]>(async () => null);
  const contexts: ActionContext[] = [];
  const read = defineAction({
    class: actionClasses.read,
    errors: [accessErrors.conflict],
    input: z.object({
      name: z.string().transform((name) => {
        steps.push("parse");

        return name;
      })
    }),
    output: z.string(),
    policy: { permission: pagePermissions.read },
    run: async ({ context, input }) => {
      contexts.push(context);

      return input.name === "taken" ? nook({ code: accessErrors.conflict.code }) : ok({ output: input.name });
    },
    summary: "A test action."
  });
  const actions = defineActions({ actions: { read }, commands: pageCommands });
  const pages = defineModule({
    actions,
    admission,
    name: "pages",
    owners: { workspace: { ownedBy, ownerOf, transfer: async () => ok(), transferAll: async () => [] } },
    permissions: { [pagePermissions.read]: ["instance", "workspace"] },
    router: createRouter((router) => router.post("/", actions.read)),
    scopeKinds: ["instance", "workspace"]
  });
  const resolve = vi.fn(workspaces.resolve);
  const tenantScoped = vi.fn(async () => ok({ ledger: [] }));
  const { engine, issue } = defineEngine<TenantRef>({
    instanceGate: { tryShared: async () => true },
    storage: { tenantScoped: tenantScoped as unknown as EngineStorage<TenantRef>["tenantScoped"] }
  });
  const messages = (async function* messages(): AsyncGenerator<ApplyMessage> {})();
  const engineApply = vi.spyOn(engine, "apply").mockReturnValue(messages);
  const door = defineDoor({
    composition: defineComposition({
      modules: [pages],
      structure: { ...workspaces, resolve },
      tenancy: workspaceTenancy
    }),
    db,
    engine,
    issue
  });

  return {
    admission,
    apply: engineApply,
    caller,
    contexts,
    db,
    door,
    messages,
    ownedBy,
    ownerOf,
    resolve,
    steps,
    tenantScoped
  };
};

type Fixture = ReturnType<typeof createFixture>;

const given =
  <Input>(input: Input) =>
  async () =>
    ok({ input });
const act = { ...call, action: pageCommands.read, input: given({ name: "home" }) };
const ledger = { ...call, action: catalogCommands.ledger, input: given({}) };

const sendApply = ({ door }: Fixture) =>
  door.apply({ ...call, input: given(request), signal: new AbortController().signal });

// The caller owns the instance, so every built-in action passes its policy. The input is refused only after admission.
const askAsOwner = (action: string) => async (fixture: Fixture) => {
  callers.set(fixture.db, { ...fixture.caller, ownsInstance: true });

  return fixture.door.act({ ...call, action, input: given(null) });
};

const applied = async (fixture: ReturnType<typeof createFixture>) => {
  await sendApply(fixture);
  const [guard] = fixture.apply.mock.calls.map(([args]) => args.guard);

  if (guard === undefined) {
    throw new Error("The apply did not reach the engine.");
  }

  return guard;
};

describe("defineDoor", () => {
  beforeEach(() => {
    vi.mocked(findCaller)
      .mockReset()
      .mockImplementation(async ({ db, key }) => (key === null ? null : (callers.get(db) ?? null)));
  });

  it("answers an action with the notices and the result, and nothing about the caller", async () => {
    const { door } = createFixture();

    expect(await door.act(act)).toStrictEqual({ notices: [notice], ok: true, result: { ok: true, output: "home" } });
    expect(findCaller).toHaveBeenCalledTimes(1);
  });

  it("runs the gateway's own role actions under their policies", async () => {
    const manager = { ...atInstance, permissions: [accessPermissions.rolesManage] };
    const remove = { ...call, action: accessActions.roles.delete.name, input: given({}), target: "instance" };

    expect(await createFixture().door.act(remove)).toStrictEqual({ code: "forbidden", ok: false });
    expect(await createFixture({ boundRoles: [manager] }).door.act(remove)).toStrictEqual({
      notices: [notice],
      ok: true,
      result: { code: "invalid_input", ok: false }
    });
  });

  // A check refuses by class and scope: a restricted scope refuses management, a suspended one operation too.
  it.each([
    { action: "pages.read", actionClass: "read", ask: ({ door }: Fixture) => door.act(act) },
    { action: "catalog.ledger", actionClass: "read", ask: ({ door }: Fixture) => door.run(ledger) },
    {
      action: "catalog.read",
      actionClass: "read",
      ask: ({ door }: Fixture) => door.run({ ...call, action: catalogCommands.read, input: given({ version: null }) })
    },
    { action: "catalog.apply", actionClass: "operation", ask: sendApply },
    { action: "bindings.grant", actionClass: "management", ask: askAsOwner(accessActions.bindings.grant.name) },
    { action: "bindings.list", actionClass: "read", ask: askAsOwner(accessActions.bindings.list.name) },
    { action: "bindings.revoke", actionClass: "security", ask: askAsOwner(accessActions.bindings.revoke.name) },
    { action: "keys.create", actionClass: "management", ask: askAsOwner(accessActions.keys.create.name) },
    { action: "keys.list", actionClass: "read", ask: askAsOwner(accessActions.keys.list.name) },
    { action: "keys.revoke", actionClass: "security", ask: askAsOwner(accessActions.keys.revoke.name) },
    { action: "ownership.transfer", actionClass: "security", ask: askAsOwner(accessActions.ownership.transfer.name) },
    { action: "roles.create", actionClass: "management", ask: askAsOwner(accessActions.roles.create.name) },
    { action: "roles.delete", actionClass: "management", ask: askAsOwner(accessActions.roles.delete.name) },
    { action: "roles.list", actionClass: "read", ask: askAsOwner(accessActions.roles.list.name) }
  ])(
    "asks the admission check about $action as $actionClass, in the scope's whole chain",
    async ({ action, actionClass, ask }) => {
      const fixture = createFixture();

      await ask(fixture);

      expect(fixture.admission).toHaveBeenCalledExactlyOnceWith({
        action,
        actionClass,
        chain: [workspace, { kind: "instance" }],
        now: expect.any(Date)
      });
    }
  );

  it.each([
    { ask: ({ door }: Fixture) => door.run(ledger), method: "run" },
    { ask: sendApply, method: "apply" }
  ])("starts no engine work on $method in a suspended scope", async ({ ask }) => {
    const fixture = createFixture({ admits: false });

    expect(await ask(fixture)).toStrictEqual({
      code: "admission_denied",
      notices: [notice],
      ok: false,
      reason: "suspended"
    });
    expect(fixture.tenantScoped).not.toHaveBeenCalled();
    expect(fixture.apply).not.toHaveBeenCalled();
  });

  it("parses input only after admission", async () => {
    const admitted = createFixture();
    const refused = createFixture({ admits: false });

    await admitted.door.act(act);

    expect(await refused.door.act({ ...act, input: given("nonsense") })).toStrictEqual({
      code: "admission_denied",
      notices: [notice],
      ok: false,
      reason: "suspended"
    });
    expect(admitted.steps).toStrictEqual(["admission", "parse"]);
    expect(refused.steps).toStrictEqual(["admission"]);
  });

  it.each([
    { code: "unauthenticated", refuse: { credential: null } },
    { code: "unknown_action", refuse: { action: "pages.write" } },
    { code: "target_invalid", refuse: { target: "nonsense" } },
    { code: "forbidden", refuse: { target: "instance" } },
    { code: "admission_denied", refuse: {} }
  ])("never reads the input of a caller refused with $code", async ({ code, refuse }) => {
    const { door } = createFixture({ admits: code !== "admission_denied" });
    const input = vi.fn(given({ name: "home" }));

    expect(await door.act({ ...act, input, ...refuse })).toMatchObject({ code, ok: false });
    expect(input).not.toHaveBeenCalled();
  });

  it("answers invalid input, with the notices, when the request has none, and runs no action", async () => {
    const { contexts, door } = createFixture();
    const input = async () => nook({ code: actionErrors.invalidInput.code });

    expect(await door.act({ ...act, input })).toStrictEqual({
      notices: [notice],
      ok: true,
      result: { code: "invalid_input", ok: false }
    });
    expect(contexts).toStrictEqual([]);
  });

  it("throws what reading the input throws, and runs no action", async () => {
    const { contexts, door } = createFixture();
    const failure = new Error("The request could not be read.");

    await expect(door.act({ ...act, input: async () => Promise.reject(failure) })).rejects.toBe(failure);
    expect(contexts).toStrictEqual([]);
  });

  it.each([
    { code: "invalid_input", input: {} },
    { code: "conflict", input: { name: "taken" } }
  ])("keeps the notices when an action fails with $code", async ({ code, input }) => {
    const { door } = createFixture();

    expect(await door.act({ ...act, input: given(input) })).toStrictEqual({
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
    const action = type as RunCommand["type"];
    const input = vi.fn(given({ version: null }));

    expect(await door.run({ ...call, action, input })).toStrictEqual({ code: "unknown_action", ok: false });
    expect(input).not.toHaveBeenCalled();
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

  const methods = [
    {
      ask: ({ door, input, ...refuse }: Ask) => door.run({ ...ledger, ...refuse, input }),
      method: "run"
    },
    {
      ask: ({ door, input, ...refuse }: Ask) =>
        door.apply({ ...call, ...refuse, input, signal: new AbortController().signal }),
      method: "apply"
    }
  ];
  const refusals = [
    { code: "unauthenticated", refuse: { credential: null } },
    { code: "target_invalid", refuse: { target: "nonsense" } },
    { code: "forbidden", refuse: { target: "instance" } },
    { code: "admission_denied", refuse: {} }
  ];

  describe.each(methods)("$method", ({ ask }) => {
    it.each(refusals)("never reads the input of a caller refused with $code", async ({ code, refuse }) => {
      const { door } = createFixture({ admits: code !== "admission_denied" });
      const input = vi.fn(given({}));

      expect(await ask({ door, input, ...refuse })).toMatchObject({ code, ok: false });
      expect(input).not.toHaveBeenCalled();
    });

    it("answers invalid input, with the notices, when the request has none, and starts no work", async () => {
      const { apply, door, tenantScoped } = createFixture();
      const input = async () => nook({ code: actionErrors.invalidInput.code });

      expect(await ask({ door, input })).toStrictEqual({
        notices: [notice],
        ok: true,
        result: { code: "invalid_input", ok: false }
      });
      expect(apply).not.toHaveBeenCalled();
      expect(tenantScoped).not.toHaveBeenCalled();
    });
  });

  it("runs the command that the gate asked about, whatever type the input holds", async () => {
    const { apply, door } = createFixture();
    // Only an untyped caller can send this.
    const input = given({ request, type: catalogCommands.apply } as object);

    expect(await door.run({ ...ledger, input })).toMatchObject({ ok: true, result: { ledger: [], ok: true } });
    expect(apply).not.toHaveBeenCalled();
  });

  it("hands an apply to the engine for the caller and the tenant of the target", async () => {
    const { apply, door, messages } = createFixture();
    const { signal } = new AbortController();

    expect(await door.apply({ ...call, input: given(request), signal })).toStrictEqual({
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

    expect(await door.apply({ ...call, input: given({ dryRun: false }), signal })).toStrictEqual({
      notices: [notice],
      ok: true,
      result: { code: "invalid_input", ok: false }
    });
    expect(apply).not.toHaveBeenCalled();
  });

  it("rechecks an apply from the credential on", async () => {
    const fixture = createFixture();
    const guard = await applied(fixture);

    expect(findCaller).toHaveBeenCalledTimes(1);
    expect(await guard.recheck()).toBe(true);
    expect(findCaller).toHaveBeenCalledTimes(2);
    expect(fixture.resolve).toHaveBeenCalledTimes(2);
    expect(fixture.admission).toHaveBeenCalledTimes(1);
  });

  // An apply commits only if its caller may still migrate the same tenant at that moment.
  it.each([
    { lose: ({ db }: Fixture) => callers.set(db, null), what: "the key is revoked" },
    {
      lose: ({ caller, db }: Fixture) => callers.set(db, { ...caller, boundRoles: [] }),
      what: "the binding is removed"
    },
    {
      lose: ({ resolve }: Fixture) => resolve.mockResolvedValue(nook({ code: "scope_unavailable" })),
      what: "the scope no longer resolves"
    },
    {
      // Allowed by ownership alone, which then goes.
      held: { boundRoles: [], owns: true },
      lose: ({ ownerOf }: Fixture) => ownerOf.mockResolvedValue(null),
      what: "the caller loses ownership"
    },
    {
      held: { boundRoles: [atInstance], owns: false },
      lose: ({ resolve }: Fixture) => {
        const tenant = workspaceTenancy.schema.parse({ workspaceId: otherWorkspaceId });

        resolve.mockResolvedValue(
          ok({ resolution: { chain: [workspace, { kind: "instance" }], target: { kind: "tenant", tenant } } })
        );
      },
      what: "the scope has moved to another tenant"
    }
  ])("fails the recheck once $what", async ({ held = { boundRoles: [member], owns: false }, lose }) => {
    const fixture = createFixture({ boundRoles: held.boundRoles });

    if (held.owns) {
      fixture.ownerOf.mockResolvedValue("key:k1");
    }

    const guard = await applied(fixture);

    lose(fixture);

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

    expect(again).toBe(visibility);
    expect(await visibility.owned()).toStrictEqual([workspace]);
    expect(ownedBy).toHaveBeenCalledTimes(1);
  });

  it("refuses a list to a caller whose only binding names another scope's role", async () => {
    const foreign = { ...member, ownerScope: { id: otherWorkspaceId, kind: "workspace" } };
    const { door } = createFixture({ boundRoles: [foreign] });

    expect(await door.act({ ...call, action: accessActions.roles.list.name, input: given({}) })).toStrictEqual({
      code: "forbidden",
      ok: false
    });
  });

  it("answers what the caller holds at another scope", async () => {
    const elsewhereId = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";
    const elsewhere = {
      ...member,
      permissions: [accessPermissions.catalogRead],
      scope: { id: elsewhereId, kind: "workspace" }
    };
    const { contexts, door, ownerOf } = createFixture({ boundRoles: [member, elsewhere] });
    const full = { isOwner: false, permissions: new Set(["pages:read", "catalog:read", "catalog:migrate"]) };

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
  });

  it.each([
    { scope: { id: "gone", kind: "workspace" }, what: "an id the structure cannot resolve" },
    { scope: { id: workspaceId, kind: "folder" }, what: "a kind the structure no longer has" }
  ])("answers null for the access at $what", async ({ scope }) => {
    const { contexts, door } = createFixture();

    await door.act(act);

    expect(await contexts[0]?.accessAt(scope)).toBeNull();
  });

  // A workspace role gives nothing at the instance, and a change committed before the action's transaction counts.
  it.each([
    { found: (caller: Caller) => caller, permissions: ["catalog:read"], what: "only what its role there gives" },
    {
      found: (caller: Caller) => ({ ...caller, boundRoles: [member] }),
      permissions: [],
      what: "nothing once that binding is removed"
    },
    { found: () => null, permissions: [], what: "nothing once its key is revoked" }
  ])("gives a caller at the instance $what", async ({ found, permissions }) => {
    const reader = { ...atInstance, permissions: [accessPermissions.catalogRead] };
    const { caller, contexts, db, door } = createFixture({ boundRoles: [member, reader] });

    await door.act(act);

    const access = await db.transaction().execute(async (tx) => {
      callers.set(tx, found(caller));

      return contexts[0]?.instanceAccess({ tx });
    });

    expect(access).toStrictEqual({ isOwner: false, permissions: new Set(permissions) });
  });
});
