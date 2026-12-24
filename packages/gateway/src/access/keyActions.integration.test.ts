// Only a server shows that a refused creation leaves no row, how the database's clock and a concurrent delete or
// transfer are seen, in what order rows are locked, which keys a list or a revocation reaches, and that no user's name
// is ever cast to a uuid.
import type { Kysely } from "kysely";
import type { z } from "zod";

import { defineEngine } from "@thresholdkit/engine";
import { type Nullable } from "@thresholdkit/utilities";
import { describe, expect, vi } from "vite-plus/test";

import { ownerStore, workspaceTenancy, workspaces } from "../composition/composition.testUtils";
import { defineThresholdModule } from "../composition/defineThresholdModule";
import { clockTimestamp } from "../database/expressions/columnTypes";
import { GATEWAY_SCHEMA } from "../database/gatewaySchema";
import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { findCaller } from "../identity/callerReader";
import { createKey, isKey } from "../identity/keyFormat";
import { createKeySubject } from "../identity/subject";
import { defineDoor } from "../requests/defineDoor";
import { BLOCKED_TIMEOUT_MS, commitWhenBlocking } from "./blockedSessions.testUtils";

const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
// Long enough for the create to begin its transaction before the expiry passes.
const EXPIRES_IN_MS = 2000;
const atWorkspace = `workspace:${WORKSPACE_ID}`;
const SHOWN_CHARACTERS = 4;

const pages = defineThresholdModule({
  name: "pages",
  owners: { workspace: ownerStore },
  scopeKinds: ["instance", "workspace"]
});

type TenantRef = z.output<typeof workspaceTenancy.schema>;

// No key action reaches the engine.
const defineTestDoor = ({ db, structure = workspaces }: { db: Kysely<unknown>; structure?: typeof workspaces }) =>
  defineDoor({
    composition: { modules: [pages], structure, tenancy: workspaceTenancy },
    db,
    ...defineEngine<TenantRef>({
      instanceGate: { tryShared: async () => true },
      storage: {
        tenantScoped: async () => {
          throw new Error("The engine is not part of this test.");
        }
      }
    })
  });

const insertKey = async (db: Kysely<unknown>) => {
  const { keyHash, plaintext } = createKey();
  const { id } = await gatewayTables(db)
    .insertInto("keys")
    .values({ key_hash: keyHash, name: "ci" })
    .returning("id")
    .executeTakeFirstOrThrow();

  return { id, plaintext, subject: createKeySubject(id) };
};

// A caller that owns the instance, and a workspace role.
const prepare = async ({ db, server }: { db: Kysely<unknown>; server: Kysely<unknown> }) => {
  const tables = gatewayTables(db);
  await tables.insertInto("scope_kinds").values({ name: "workspace" }).execute();
  const caller = await insertKey(db);
  await tables.insertInto("instance_owner").values({ subject: caller.subject }).execute();
  const { id: roleId } = await tables
    .insertInto("roles")
    .values({ name: "editor", owner_scope_id: WORKSPACE_ID, owner_scope_kind: "workspace", scope_kind: "workspace" })
    .returning("id")
    .executeTakeFirstOrThrow();

  const door = defineTestDoor({ db: server });
  const act = ({
    action,
    credential = caller.plaintext,
    input,
    target = atWorkspace
  }: {
    action: string;
    credential?: string;
    input: unknown;
    target?: string;
  }) => door.act({ action, credential, input, requestId: "request", target });
  const create = (expiresAt?: string) => act({ action: "keys.create", input: { expiresAt, name: "deploy", roleId } });
  const written = async () =>
    tables
      .selectNoFrom((eb) => [
        eb
          .selectFrom("role_bindings")
          .select((bindings) => bindings.cast<number>(bindings.fn.countAll(), "integer").as("count"))
          .$asScalar()
          .$notNull()
          .as("bindings"),
        eb
          .selectFrom("keys")
          .select((keys) => keys.cast<number>(keys.fn.countAll(), "integer").as("count"))
          .$asScalar()
          .$notNull()
          .as("keys")
      ])
      .executeTakeFirstOrThrow();

  return { act, caller, create, roleId, written };
};

const failed = (code: string) => ({ notices: [], ok: true, result: { code, ok: false } });
const done = { result: { ok: true } };
// The caller's own key only.
const nothingWritten = { bindings: 0, keys: 1 };

const itWithKeyCaller = createItWithServer(({ database, server }) => prepare({ db: database.db, server: server.db }));

describe("key actions against Postgres", () => {
  itWithKeyCaller(
    "leaves neither a key nor a binding when the role's delete commits first",
    async ({ database: { db }, prepared }) => {
      const { create, roleId, written } = prepared;
      const blocker = await db.startTransaction().execute();
      await gatewayTables(blocker).deleteFrom("roles").where("id", "=", roleId).execute();

      const created = await commitWhenBlocking({
        blocker,
        db,
        statement: `insert into "${GATEWAY_SCHEMA}"."role_bindings"`,
        work: () => create()
      });

      expect(created).toStrictEqual(failed("role_not_found"));
      expect(await written()).toStrictEqual(nothingWritten);
    }
  );

  itWithKeyCaller(
    "stores a key that opens what its role gives at the target, and keeps no plaintext",
    async ({ database: { db }, server: { db: server }, prepared }) => {
      const { act, create, roleId } = prepared;
      const tables = gatewayTables(db);
      await tables.insertInto("role_permissions").values({ permission: "keys:manage", role_id: roleId }).execute();

      const created = await create();

      if (!created.ok || !created.result.ok) {
        throw new Error("The key was not created.");
      }

      const { id, key } = created.result.output as { id: string; key: string };
      const scope = { id: WORKSPACE_ID, kind: "workspace" };

      expect(isKey(key)).toBe(true);
      expect(await findCaller({ db: server, key })).toStrictEqual({
        boundRoles: [{ ownerScope: scope, permissions: ["keys:manage"], scope }],
        ownsInstance: false,
        subject: `key:${id}`
      });
      expect(await act({ action: "keys.list", input: {} })).toMatchObject({
        result: { output: { keys: [{ id, lastFour: key.slice(-SHOWN_CHARACTERS), name: "deploy" }] } }
      });
      const stored = await tables.selectFrom("keys").select(["name", "last_four as lastFour"]).execute();

      expect(JSON.stringify(stored)).not.toContain(key);
    }
  );

  itWithKeyCaller("creates a key only for a caller that may grant the role", async ({ database: { db }, prepared }) => {
    const { act, roleId, written } = prepared;
    await gatewayTables(db)
      .insertInto("role_permissions")
      .values({ permission: "catalog:read", role_id: roleId })
      .execute();
    const createBy = async (permissions: readonly string[]) => {
      const manager = await insertKey(db);
      const held = await insertRole({ db, name: permissions.join(","), permissions, scopeKind: "workspace" });
      await bind({ db, roleId: held, scope: atTarget, subject: manager.subject });

      return act({ action: "keys.create", credential: manager.plaintext, input: { name: "deploy", roleId } });
    };

    expect(await createBy(["catalog:read", "keys:manage"])).toStrictEqual(failed("forbidden"));
    expect(await createBy(["bindings:manage", "keys:manage"])).toStrictEqual(failed("escalation"));
    // The caller's key and the two managers, with their one binding each.
    expect(await written()).toStrictEqual({ bindings: 2, keys: 3 });
  });

  itWithKeyCaller("judges the expiry on the database's clock, and leaves neither row behind", async ({ prepared }) => {
    const { act, create, written } = prepared;

    expect(await create("2000-01-01T00:00:00Z")).toStrictEqual(failed("expiry_in_past"));
    expect(await written()).toStrictEqual(nothingWritten);
    // Finer than Postgres keeps, which would round it into the year 10000 and break the list.
    expect(await create("9999-12-31T23:59:59.9999999Z")).toMatchObject(done);
    expect(await written()).toStrictEqual({ bindings: 1, keys: 2 });
    expect(await act({ action: "keys.list", input: {} })).toMatchObject({
      result: { ok: true, output: { keys: [{ expiresAt: "9999-12-31T23:59:59.999Z" }] } }
    });
  });

  itWithKeyCaller(
    "refuses an expiry that passes while the create waits for the caller's key",
    async ({ database: { db }, prepared }) => {
      const { caller, create, written } = prepared;
      const blocker = await db.startTransaction().execute();
      await gatewayTables(blocker)
        .selectFrom("keys")
        .select("id")
        .where("id", "=", caller.id)
        .forNoKeyUpdate()
        .execute();
      const expiresAt = new Date(Date.now() + EXPIRES_IN_MS);
      const hasPassed = async () => {
        const { passed } = await db
          .selectNoFrom((eb) => eb(clockTimestamp, ">", expiresAt).as("passed"))
          .executeTakeFirstOrThrow();

        expect(passed).toBeTruthy();
      };

      const created = await commitWhenBlocking({
        beforeCommit: () => vi.waitFor(hasPassed, { timeout: BLOCKED_TIMEOUT_MS }),
        blocker,
        db,
        work: () => create(expiresAt.toISOString())
      });

      expect(created).toStrictEqual(failed("expiry_in_past"));
      expect(await written()).toStrictEqual(nothingWritten);
    }
  );

  itWithKeyCaller("lists the key bound at the target beside a user's binding", async ({ prepared }) => {
    const { act, create, roleId } = prepared;
    await create();

    expect(await act({ action: "bindings.grant", input: { roleId, subject: "user:not-a-uuid" } })).toMatchObject(done);
    expect(await act({ action: "keys.list", input: {} })).toMatchObject({
      result: { ok: true, output: { keys: [{ name: "deploy", revokedAt: null }] } }
    });
  });

  itWithKeyCaller(
    "sees ownership given to the key while its revocation waits, and leaves the key live",
    async ({ database: { db }, prepared }) => {
      const { act } = prepared;
      const { id, subject } = await insertKey(db);
      // Stands in for a transfer: it holds the key's row and makes the key an owner.
      const blocker = await db.startTransaction().execute();
      await gatewayTables(blocker).selectFrom("keys").select("id").where("id", "=", id).forNoKeyUpdate().execute();
      await gatewayTables(blocker).updateTable("instance_owner").set({ subject }).execute();

      const revoked = await commitWhenBlocking({
        blocker,
        db,
        statement: `update "${GATEWAY_SCHEMA}"."keys"`,
        work: () => act({ action: "keys.revoke", input: { keyId: id } })
      });

      expect(revoked).toStrictEqual(failed("owner_key"));
      expect(
        await gatewayTables(db).selectFrom("keys").select("revoked_at as revokedAt").where("id", "=", id).execute()
      ).toStrictEqual([{ revokedAt: null }]);
    }
  );
});

const OTHER_WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const MISSING_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";
const atSibling = { scope_id: OTHER_WORKSPACE_ID, scope_kind: "workspace" };
const atTarget = { scope_id: WORKSPACE_ID, scope_kind: "workspace" };
const atInstance = { scope_id: null, scope_kind: "instance" };

const insertRole = async ({
  db,
  name,
  permissions,
  scopeKind
}: {
  db: Kysely<unknown>;
  name: string;
  permissions: readonly string[];
  scopeKind: string;
}) => {
  const { id } = await gatewayTables(db)
    .insertInto("roles")
    .values({ name, scope_kind: scopeKind })
    .returning("id")
    .executeTakeFirstOrThrow();
  await gatewayTables(db)
    .insertInto("role_permissions")
    .values(permissions.map((permission) => ({ permission, role_id: id })))
    .execute();

  return id;
};

const bind = ({
  db,
  roleId,
  scope,
  subject
}: {
  db: Kysely<unknown>;
  roleId: string;
  scope: { scope_id: Nullable<string>; scope_kind: string };
  subject: string;
}) =>
  gatewayTables(db)
    .insertInto("role_bindings")
    .values({ ...scope, role_id: roleId, subject })
    .execute();

const revokedAtOf = async ({ db, id }: { db: Kysely<unknown>; id: string }) => {
  const key = await gatewayTables(db)
    .selectFrom("keys")
    .select("revoked_at as revokedAt")
    .where("id", "=", id)
    .executeTakeFirst();

  return key?.revokedAt;
};

const revoked = { notices: [], ok: true, result: { ok: true, output: {} } };

describe("key lists and revocations against Postgres", () => {
  itWithKeyCaller("lists only the keys bound at exactly the target", async ({ database: { db }, prepared }) => {
    const { act, roleId } = prepared;
    const parentRole = await insertRole({ db, name: "reader", permissions: ["catalog:read"], scopeKind: "instance" });
    const here = await insertKey(db);
    const above = await insertKey(db);
    const beside = await insertKey(db);
    await bind({ db, roleId, scope: atTarget, subject: here.subject });
    await bind({ db, roleId: parentRole, scope: atInstance, subject: above.subject });
    await bind({ db, roleId, scope: atSibling, subject: beside.subject });

    // The whole entry, so nothing else of the row, such as the hash, comes out.
    expect(await act({ action: "keys.list", input: {} })).toStrictEqual({
      notices: [],
      ok: true,
      result: {
        ok: true,
        output: {
          keys: [
            {
              createdAt: expect.any(String),
              expiresAt: null,
              id: here.id,
              lastFour: null,
              name: "ci",
              revokedAt: null
            }
          ]
        }
      }
    });

    expect(await act({ action: "keys.revoke", input: { keyId: here.id } })).toStrictEqual(revoked);
    const revokedAt = await revokedAtOf({ db, id: here.id });

    expect(await act({ action: "keys.list", input: {} })).toMatchObject({
      result: { output: { keys: [{ id: here.id, revokedAt: revokedAt?.toISOString() }] } }
    });
  });

  itWithKeyCaller(
    "revokes the one key named, once, and answers ok when it is revoked already",
    async ({ database: { db }, prepared }) => {
      const { act, caller } = prepared;
      const named = await insertKey(db);
      const other = await insertKey(db);
      const revoke = (keyId: string) => act({ action: "keys.revoke", input: { keyId } });

      expect(await revoke(named.id)).toStrictEqual(revoked);
      const revokedAt = await revokedAtOf({ db, id: named.id });
      expect(revokedAt).toBeInstanceOf(Date);
      expect(await revokedAtOf({ db, id: other.id })).toBeNull();
      expect(await revokedAtOf({ db, id: caller.id })).toBeNull();

      expect(await revoke(named.id)).toStrictEqual(revoked);
      expect(await revokedAtOf({ db, id: named.id })).toStrictEqual(revokedAt);
      expect(await revoke(MISSING_ID)).toStrictEqual(failed("key_not_found"));
    }
  );

  itWithKeyCaller("revokes the caller's own key, which then opens nothing", async ({ database: { db }, prepared }) => {
    const { act, roleId } = prepared;
    const own = await insertKey(db);
    await bind({ db, roleId, scope: atTarget, subject: own.subject });
    // Written in capitals, it is still the caller's own, for which it needs no permission.
    const keyId = own.id.toUpperCase();
    const revoke = () => act({ action: "keys.revoke", credential: own.plaintext, input: { keyId } });

    expect(await revoke()).toStrictEqual(revoked);
    expect(await revokedAtOf({ db, id: own.id })).toBeInstanceOf(Date);
    expect(await revoke()).toMatchObject({ ok: false });
  });

  itWithKeyCaller(
    "lets a manager that owns nothing revoke a key of the target only within what it holds itself",
    async ({ database: { db }, prepared }) => {
      const { act, roleId } = prepared;
      const admin = await gatewayTables(db)
        .selectFrom("roles")
        .select("id")
        .where("name", "=", "admin")
        .executeTakeFirstOrThrow();
      const stronger = await insertRole({ db, name: "roler", permissions: ["roles:manage"], scopeKind: "instance" });
      const binderAt = (scopeKind: string) =>
        insertRole({ db, name: `${scopeKind} binder`, permissions: ["bindings:manage"], scopeKind });
      const manager = await insertKey(db);
      const weak = await insertKey(db);
      const strong = await insertKey(db);
      const elsewhere = await insertKey(db);
      const unbound = await insertKey(db);
      const withoutKeys = await insertKey(db);
      await bind({ db, roleId: await binderAt("workspace"), scope: atTarget, subject: withoutKeys.subject });
      await bind({ db, roleId: await binderAt("instance"), scope: atInstance, subject: withoutKeys.subject });
      await bind({ db, roleId: admin.id, scope: atInstance, subject: manager.subject });
      await bind({ db, roleId, scope: atTarget, subject: weak.subject });
      await bind({ db, roleId, scope: atTarget, subject: strong.subject });
      await bind({ db, roleId: stronger, scope: atInstance, subject: strong.subject });
      await bind({ db, roleId, scope: atSibling, subject: elsewhere.subject });
      const revoke = (keyId: string, target?: string) =>
        act({ action: "keys.revoke", credential: manager.plaintext, input: { keyId }, target });

      expect(await revoke(elsewhere.id)).toStrictEqual(failed("key_not_found"));
      expect(await revoke(MISSING_ID)).toStrictEqual(failed("key_not_found"));
      expect(await revoke(unbound.id)).toStrictEqual(failed("key_not_found"));
      expect(await revoke(strong.id)).toStrictEqual(failed("escalation"));
      // The id is found as the database spells it, however the request wrote it.
      expect(await revoke(weak.id.toUpperCase())).toStrictEqual(revoked);
      expect(await revokedAtOf({ db, id: elsewhere.id })).toBeNull();
      expect(await revokedAtOf({ db, id: strong.id })).toBeNull();
      expect(await revoke(unbound.id, "instance")).toStrictEqual(revoked);

      // Without keys:manage a caller learns nothing: a missing key answers as any other.
      for (const target of [atWorkspace, "instance"]) {
        const asked = {
          action: "keys.revoke",
          credential: withoutKeys.plaintext,
          input: { keyId: MISSING_ID },
          target
        };

        expect(await act(asked)).toStrictEqual(failed("forbidden"));
      }
    }
  );

  itWithKeyCaller(
    "lets a manager revoke a key only where it may take away every binding of it",
    async ({ database: { db }, prepared }) => {
      const { act } = prepared;
      const tables = gatewayTables(db);
      await tables.insertInto("scope_kinds").values({ name: "board" }).execute();
      const roleWith = async (permissions: readonly string[]) =>
        insertRole({ db, name: permissions.join(","), permissions, scopeKind: "workspace" });
      const manage = await roleWith(["bindings:manage", "keys:manage"]);
      const onlyBindings = await roleWith(["bindings:manage"]);
      const onlyKeys = await roleWith(["keys:manage"]);
      const reader = await roleWith(["catalog:read"]);
      const manager = await insertKey(db);
      await bind({ db, roleId: manage, scope: atTarget, subject: manager.subject });
      const revoke = (keyId: string) => act({ action: "keys.revoke", credential: manager.plaintext, input: { keyId } });
      // A key bound at the target and at one other scope, where the manager holds `held`.
      const keyAlsoBoundAt = async ({
        held = null,
        id,
        kind = "workspace",
        roleId = manage
      }: {
        held?: Nullable<string>;
        id: string;
        kind?: string;
        roleId?: string;
      }) => {
        const key = await insertKey(db);
        const scope = { scope_id: id, scope_kind: kind };
        await bind({ db, roleId: manage, scope: atTarget, subject: key.subject });
        await bind({ db, roleId, scope, subject: key.subject });

        if (held !== null) {
          await bind({ db, roleId: held, scope, subject: manager.subject });
        }

        return key;
      };
      const noKeys = await keyAlsoBoundAt({ held: onlyBindings, id: "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f11" });
      const noBindings = await keyAlsoBoundAt({ held: onlyKeys, id: "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f12" });
      const stronger = await keyAlsoBoundAt({
        held: manage,
        id: "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f13",
        roleId: reader
      });
      const boarder = await insertRole({ db, name: "boarder", permissions: ["catalog:read"], scopeKind: "board" });
      const unresolved = await keyAlsoBoundAt({
        id: "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f14",
        kind: "board",
        roleId: boarder
      });
      const unrelated = await keyAlsoBoundAt({ id: "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f15" });

      for (const { code, key } of [
        { code: "forbidden", key: noKeys },
        { code: "forbidden", key: noBindings },
        { code: "escalation", key: stronger },
        { code: "forbidden", key: unresolved },
        { code: "forbidden", key: unrelated }
      ]) {
        expect(await revoke(key.id)).toStrictEqual(failed(code));
        expect(await revokedAtOf({ db, id: key.id })).toBeNull();
      }

      // The instance owner may, also where no scope resolves any more.
      expect(await act({ action: "keys.revoke", input: { keyId: unresolved.id } })).toStrictEqual(revoked);

      // The refused manager can still end the key's access at its own scope, after which the key is none of its concern.
      const { id: bindingId } = await tables
        .selectFrom("role_bindings")
        .select("id")
        .where("subject", "=", unrelated.subject)
        .where("scope_id", "=", WORKSPACE_ID)
        .executeTakeFirstOrThrow();
      const removed = await act({ action: "bindings.revoke", credential: manager.plaintext, input: { bindingId } });

      expect(removed).toStrictEqual(revoked);
      expect(await revoke(unrelated.id)).toStrictEqual(failed("key_not_found"));
    }
  );

  // A key can be bound at hundreds of scopes, and asking about all of them at once would fill the pool's queue.
  itWithKeyCaller(
    "resolves the scopes of a key one at a time, each once, and stops at the first refusal",
    async ({ database: { db }, server: { db: server }, prepared: { roleId } }) => {
      const [first, refusing, last] = [
        "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f21",
        "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f22",
        "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f23"
      ] as const;
      const manage = await insertRole({
        db,
        name: "manage",
        permissions: ["bindings:manage", "keys:manage"],
        scopeKind: "workspace"
      });
      const manager = await insertKey(db);
      const key = await insertKey(db);
      const at = (id: string) => ({ scope_id: id, scope_kind: "workspace" });

      for (const id of [WORKSPACE_ID, first, last]) {
        await bind({ db, roleId: manage, scope: at(id), subject: manager.subject });
      }

      for (const id of [WORKSPACE_ID, first, refusing, last]) {
        await bind({ db, roleId, scope: at(id), subject: key.subject });
      }

      // A second binding at one scope, which is not asked about again.
      await bind({ db, roleId: manage, scope: at(first), subject: key.subject });
      let open = 0;
      const openAtOnce: number[] = [];
      const resolve = vi.fn<(typeof workspaces)["resolve"]>(async (args) => {
        open += 1;
        openAtOnce.push(open);
        await new Promise((done) => setImmediate(done));
        open -= 1;

        return workspaces.resolve(args);
      });
      const door = defineTestDoor({ db: server, structure: { ...workspaces, resolve } });

      const answer = await door.act({
        action: "keys.revoke",
        credential: manager.plaintext,
        input: { keyId: key.id },
        requestId: "request",
        target: atWorkspace
      });

      expect(answer).toStrictEqual(failed("forbidden"));
      // The target, the first scope and the refusing one.
      expect(openAtOnce).toStrictEqual([1, 1, 1]);
    }
  );

  itWithKeyCaller(
    "takes the instance owner's row before the caller's key at the instance",
    async ({ database: { db }, prepared }) => {
      const { act, caller } = prepared;
      const viewer = await gatewayTables(db)
        .selectFrom("roles")
        .select("id")
        .where("name", "=", "viewer")
        .executeTakeFirstOrThrow();
      const blocker = await db.startTransaction().execute();
      await gatewayTables(blocker).selectFrom("instance_owner").select("subject").forNoKeyUpdate().execute();

      const created = await commitWhenBlocking({
        // The create waits for the owner's row, so the caller's key must still be free to lock.
        beforeCommit: async () => {
          const free = await gatewayTables(db)
            .selectFrom("keys")
            .select("id")
            .where("id", "=", caller.id)
            .forNoKeyUpdate()
            .skipLocked()
            .execute();

          expect(free).toStrictEqual([{ id: caller.id }]);
        },
        blocker,
        db,
        work: () => act({ action: "keys.create", input: { name: "deploy", roleId: viewer.id }, target: "instance" })
      });

      expect(created).toMatchObject(done);
    }
  );
});
