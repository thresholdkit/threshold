// Only a server shows that a refused creation leaves no row, how the database's clock and a concurrent delete or
// transfer are seen, in what order rows are locked, which keys a list or a revocation reaches, and that no user's name
// is ever cast to a uuid.
import type { Kysely } from "kysely";
import type { z } from "zod";

import { defineEngine } from "@thresholdkit/engine";
import { prepareStorage } from "@thresholdkit/postgres";
import { createItWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { describe, expect, vi } from "vite-plus/test";

import { ownerStore, workspaceTenancy, workspaces } from "../composition/composition.testUtils";
import { defineThresholdModule } from "../composition/defineThresholdModule";
import { clockTimestamp } from "../database/expressions/columnTypes";
import { gatewayTables } from "../database/gatewayTables";
import { gatewayTrack } from "../database/gatewayTrack";
import { createKey } from "../identity/keyFormat";
import { createKeySubject } from "../identity/subject";
import { defineDoor } from "../requests/defineDoor";
import { BLOCKED_TIMEOUT_MS, commitWhenBlocking } from "./blockedSessions.testUtils";

const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
// Long enough for the create to begin its transaction before the expiry passes.
const EXPIRES_IN_MS = 2000;
const atWorkspace = `workspace:${WORKSPACE_ID}`;

const pages = defineThresholdModule({
  name: "pages",
  owners: { workspace: ownerStore },
  scopeKinds: ["instance", "workspace"]
});

type TenantRef = z.output<typeof workspaceTenancy.schema>;

// No key action reaches the engine.
const defineTestDoor = (db: Kysely<unknown>) =>
  defineDoor({
    composition: { modules: [pages], structure: workspaces, tenancy: workspaceTenancy },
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
const prepare = async (db: Kysely<unknown>) => {
  expect(await prepareStorage({ components: [gatewayTrack], db, mode: "apply", scoping: null })).toMatchObject({
    ok: true
  });
  const tables = gatewayTables(db);
  await tables.insertInto("scope_kinds").values({ name: "workspace" }).execute();
  const caller = await insertKey(db);
  await tables.insertInto("instance_owner").values({ subject: caller.subject }).execute();
  const { id: roleId } = await tables
    .insertInto("roles")
    .values({ name: "editor", owner_scope_id: WORKSPACE_ID, owner_scope_kind: "workspace", scope_kind: "workspace" })
    .returning("id")
    .executeTakeFirstOrThrow();

  const door = defineTestDoor(db);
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
  const written = async () => {
    const bindings = await tables.selectFrom("role_bindings").select("id").execute();
    const keys = await tables.selectFrom("keys").select("id").execute();

    return { bindings: bindings.length, keys: keys.length };
  };

  return { act, caller, create, roleId, written };
};

const failed = (code: string) => ({ notices: [], ok: true, result: { code, ok: false } });
const done = { result: { ok: true } };
// The caller's own key only.
const nothingWritten = { bindings: 0, keys: 1 };

const itWithKeyCaller = createItWithDatabase(({ db }) => prepare(db));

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
        statement: `insert into "gateway"."role_bindings"`,
        work: () => create()
      });

      expect(created).toStrictEqual(failed("role_not_found"));
      expect(await written()).toStrictEqual(nothingWritten);
    }
  );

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
        statement: `update "gateway"."keys"`,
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
  permission,
  scopeKind
}: {
  db: Kysely<unknown>;
  name: string;
  permission: string;
  scopeKind: string;
}) => {
  const { id } = await gatewayTables(db)
    .insertInto("roles")
    .values({ name, scope_kind: scopeKind })
    .returning("id")
    .executeTakeFirstOrThrow();
  await gatewayTables(db).insertInto("role_permissions").values({ permission, role_id: id }).execute();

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
  scope: { scope_id: string | null; scope_kind: string };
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
    const parentRole = await insertRole({ db, name: "reader", permission: "catalog:read", scopeKind: "instance" });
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
    const revoke = () => act({ action: "keys.revoke", credential: own.plaintext, input: { keyId: own.id } });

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
      const stronger = await insertRole({ db, name: "roler", permission: "roles:manage", scopeKind: "instance" });
      const manager = await insertKey(db);
      const weak = await insertKey(db);
      const strong = await insertKey(db);
      const elsewhere = await insertKey(db);
      await bind({ db, roleId: admin.id, scope: atInstance, subject: manager.subject });
      await bind({ db, roleId, scope: atTarget, subject: weak.subject });
      await bind({ db, roleId, scope: atTarget, subject: strong.subject });
      await bind({ db, roleId: stronger, scope: atInstance, subject: strong.subject });
      await bind({ db, roleId, scope: atSibling, subject: elsewhere.subject });
      const revoke = (keyId: string) => act({ action: "keys.revoke", credential: manager.plaintext, input: { keyId } });

      expect(await revoke(elsewhere.id)).toStrictEqual(failed("key_not_found"));
      expect(await revoke(strong.id)).toStrictEqual(failed("escalation"));
      expect(await revoke(weak.id)).toStrictEqual(revoked);
      expect(await revokedAtOf({ db, id: elsewhere.id })).toBeNull();
      expect(await revokedAtOf({ db, id: strong.id })).toBeNull();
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
