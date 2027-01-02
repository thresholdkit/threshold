// Only a server shows that a refused creation leaves no row, how the database's clock and a concurrent delete are seen,
// in what order rows are locked, which keys a list reaches, and that no user's name is ever cast to a uuid.
import { describe, expect, vi } from "vite-plus/test";

import { accessPermissions } from "../authorization/permissions";
import { clockTimestamp } from "../database/expressions/columnTypes";
import { GATEWAY_SCHEMA } from "../database/gatewaySchema";
import { gatewayTables } from "../database/gatewayTables";
import { findCaller } from "../identity/callerReader";
import { isKey } from "../identity/keyFormat";
import { accessActions } from "../testing/accessActions.testUtils";
import { bindRole, insertKey, insertRole, revokedAtOf } from "../testing/accessRows.testUtils";
import { BLOCKED_TIMEOUT_MS, commitWhenBlocking } from "./blockedSessions.testUtils";
import {
  INSTANCE,
  SIBLING,
  TARGET,
  WORKSPACE_ID,
  done,
  failed,
  itWithKeyCaller,
  nothingWritten,
  keyRevoked
} from "./keyScenario.testUtils";

// Long enough for the create to begin its transaction before the expiry passes.
const EXPIRES_IN_MS = 2000;
const SHOWN_CHARACTERS = 4;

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
      await tables
        .insertInto("role_permissions")
        .values({ permission: accessPermissions.keysManage, role_id: roleId })
        .execute();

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
      expect(await act({ action: accessActions.keys.list.name, input: {} })).toMatchObject({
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
      .values({ permission: accessPermissions.catalogRead, role_id: roleId })
      .execute();
    const createBy = async (permissions: ReadonlyArray<string>) => {
      const manager = await insertKey({ db });
      const held = await insertRole({ db, name: permissions.join(","), permissions, scopeKind: "workspace" });
      await bindRole({ db, roleId: held, scope: TARGET, subject: manager.subject });

      return act({
        action: accessActions.keys.create.name,
        credential: manager.plaintext,
        input: { name: "deploy", roleId }
      });
    };

    expect(await createBy([accessPermissions.catalogRead, accessPermissions.keysManage])).toStrictEqual(
      failed("forbidden")
    );
    expect(await createBy([accessPermissions.bindingsManage, accessPermissions.keysManage])).toStrictEqual(
      failed("escalation")
    );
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
    expect(await act({ action: accessActions.keys.list.name, input: {} })).toMatchObject({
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

    expect(
      await act({ action: accessActions.bindings.grant.name, input: { roleId, subject: "user:not-a-uuid" } })
    ).toMatchObject(done);
    expect(await act({ action: accessActions.keys.list.name, input: {} })).toMatchObject({
      result: { ok: true, output: { keys: [{ name: "deploy", revokedAt: null }] } }
    });
  });

  itWithKeyCaller("lists only the keys bound at exactly the target", async ({ database: { db }, prepared }) => {
    const { act, roleId } = prepared;
    const parentRole = await insertRole({
      db,
      name: "reader",
      permissions: [accessPermissions.catalogRead],
      scopeKind: "instance"
    });
    const here = await insertKey({ db });
    const above = await insertKey({ db });
    const beside = await insertKey({ db });
    await bindRole({ db, roleId, scope: TARGET, subject: here.subject });
    await bindRole({ db, roleId: parentRole, scope: INSTANCE, subject: above.subject });
    await bindRole({ db, roleId, scope: SIBLING, subject: beside.subject });

    // The whole entry, so nothing else of the row, such as the hash, comes out.
    expect(await act({ action: accessActions.keys.list.name, input: {} })).toStrictEqual({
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

    expect(await act({ action: accessActions.keys.revoke.name, input: { keyId: here.id } })).toStrictEqual(keyRevoked);
    const revokedAt = await revokedAtOf({ db, id: here.id });

    expect(await act({ action: accessActions.keys.list.name, input: {} })).toMatchObject({
      result: { output: { keys: [{ id: here.id, revokedAt: revokedAt?.toISOString() }] } }
    });
  });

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
        work: () =>
          act({
            action: accessActions.keys.create.name,
            input: { name: "deploy", roleId: viewer.id },
            target: "instance"
          })
      });

      expect(created).toMatchObject(done);
    }
  );
});
