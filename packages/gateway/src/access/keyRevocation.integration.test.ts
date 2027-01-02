import type { Kysely } from "kysely";

// Which keys a caller may take access away from, on the rows that the gateway's login can reach.
import { type Nullable, ok } from "@thresholdkit/utilities";
import { describe, expect, vi } from "vite-plus/test";

import type { ScopeRef } from "../structure/defineStructure";

import { accessPermissions } from "../authorization/permissions";
import { workspaces } from "../composition/composition.testUtils";
import { gatewayTables } from "../database/gatewayTables";
import { accessActions } from "../testing/accessActions.testUtils";
import { bindRole, insertKey, insertRole, instanceRoleId, revokedAtOf } from "../testing/accessRows.testUtils";
import {
  INSTANCE,
  SIBLING,
  TARGET,
  WORKSPACE_ID,
  atWorkspace,
  defineTestDoor,
  failed,
  itWithKeyCaller,
  keyRevoked,
  revoked
} from "./keyScenario.testUtils";
import {
  BOARD_ID,
  CARD_ID,
  CAROLS_BOARD_ID,
  OTHER_WORKSPACE_ID,
  atWorkspace as atAlicesWorkspace,
  itWithScopes,
  scopesOf
} from "./ownershipScenario.testUtils";

const MISSING_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";

type SetUp = (input: { db: Kysely<unknown>; roleId: string }) => Promise<string>;

// The id of a new key with this one binding.
const bindNewKey = async ({ db, roleId, scope }: { db: Kysely<unknown>; roleId: string; scope: ScopeRef }) => {
  const { id, subject } = await insertKey({ db });
  await bindRole({ db, roleId, scope, subject });

  return id;
};

describe("key revocations against Postgres", () => {
  // Each key owns exactly one scope: a key that owned two would hide a store that is not asked.
  itWithScopes.for<{ give: (input: { db: Kysely<unknown>; owner: string }) => Promise<unknown>; what: string }>([
    {
      give: ({ db, owner }) => gatewayTables(db).updateTable("instance_owner").set({ subject: owner }).execute(),
      what: "the instance"
    },
    {
      give: ({ db, owner }) =>
        scopesOf(db).updateTable("workspaces").set({ owner }).where("id", "=", OTHER_WORKSPACE_ID).execute(),
      what: "a workspace"
    },
    {
      give: ({ db, owner }) =>
        scopesOf(db).updateTable("boards").set({ owner }).where("id", "=", CAROLS_BOARD_ID).execute(),
      what: "a board"
    },
    {
      give: ({ db, owner }) =>
        scopesOf(db)
          .insertInto("cards")
          .values({ board_id: BOARD_ID, id: CARD_ID, owner, workspace_id: WORKSPACE_ID })
          .execute(),
      what: "a card"
    }
  ])(
    "keeps a key that owns only $what, even when it revokes itself",
    async ({ give }, { database: { db }, prepared: { act } }) => {
      const own = await insertKey({ db });
      await give({ db, owner: own.subject });

      const answer = await act({
        action: accessActions.keys.revoke.name,
        by: own,
        input: { keyId: own.id },
        target: "instance"
      });

      expect(answer).toStrictEqual(failed("owner_key"));
      expect(await revokedAtOf({ db, id: own.id })).toBeNull();
    }
  );

  // alice owns the workspace and holds no role in it that manages keys.
  itWithScopes.for<{
    answer: object;
    revokedAt: Nullable<Date>;
    scope: { id: string; kind: string };
    what: string;
  }>([
    {
      answer: keyRevoked,
      revokedAt: expect.any(Date),
      scope: { id: CAROLS_BOARD_ID, kind: "board" },
      what: "a board inside it"
    },
    {
      answer: failed("forbidden"),
      revokedAt: null,
      scope: { id: OTHER_WORKSPACE_ID, kind: "workspace" },
      what: "another workspace"
    }
  ])(
    "lets a workspace's owner revoke a key of it only where its ownership reaches: also bound at $what",
    async ({ answer, revokedAt, scope }, { database: { db }, prepared: { act, alice } }) => {
      const key = await insertKey({ db });
      for (const at of [TARGET, scope]) {
        const roleId = await insertRole({ db, name: `${at.kind} ${at.id}`, scopeKind: at.kind });
        await bindRole({ db, roleId, scope: at, subject: key.subject });
      }

      const asked = {
        action: accessActions.keys.revoke.name,
        by: alice,
        input: { keyId: key.id },
        target: atAlicesWorkspace
      };

      expect(await act(asked)).toStrictEqual(answer);
      expect(await revokedAtOf({ db, id: key.id })).toStrictEqual(revokedAt);
    }
  );

  itWithKeyCaller(
    "revokes the one key named, once, and answers ok when it is revoked already",
    async ({ database: { db }, prepared }) => {
      const { act, caller } = prepared;
      const named = await insertKey({ db });
      const other = await insertKey({ db });
      const revoke = (keyId: string) => act({ action: accessActions.keys.revoke.name, input: { keyId } });

      expect(await revoke(named.id)).toStrictEqual(keyRevoked);
      const revokedAt = await revokedAtOf({ db, id: named.id });
      expect(revokedAt).toBeInstanceOf(Date);
      expect(await revokedAtOf({ db, id: other.id })).toBeNull();
      expect(await revokedAtOf({ db, id: caller.id })).toBeNull();

      expect(await revoke(named.id)).toStrictEqual(keyRevoked);
      expect(await revokedAtOf({ db, id: named.id })).toStrictEqual(revokedAt);
      expect(await revoke(MISSING_ID)).toStrictEqual(failed("key_not_found"));
    }
  );

  itWithKeyCaller(
    "revokes the caller's own key, also when the id is in capitals",
    async ({ database: { db }, prepared }) => {
      const { act, roleId } = prepared;
      const own = await insertKey({ db });
      await bindRole({ db, roleId, scope: TARGET, subject: own.subject });
      // Written in capitals, it is still the caller's own, for which it needs no permission.
      const keyId = own.id.toUpperCase();
      const revoke = () => act({ action: accessActions.keys.revoke.name, credential: own.plaintext, input: { keyId } });

      expect(await revoke()).toStrictEqual(keyRevoked);
      expect(await revokedAtOf({ db, id: own.id })).toBeInstanceOf(Date);
      expect(await revoke()).toMatchObject({ ok: false });
    }
  );

  // A manager of the workspace that owns nothing, and holds what revoking there needs.
  const addManager = async (db: Kysely<unknown>) => {
    const manager = await insertKey({ db });
    const permissions = [accessPermissions.bindingsManage, accessPermissions.keysManage];
    const roleId = await insertRole({ db, name: "key manager", permissions, scopeKind: "workspace" });
    await bindRole({ db, roleId, scope: TARGET, subject: manager.subject });

    return manager;
  };

  itWithKeyCaller.for<{ code: string; setUp: SetUp; what: string }>([
    {
      code: "key_not_found",
      setUp: async ({ db, roleId }) => bindNewKey({ db, roleId, scope: SIBLING }),
      what: "bound at another workspace"
    },
    {
      code: "key_not_found",
      setUp: async ({ db }) => {
        await gatewayTables(db).insertInto("scope_kinds").values({ name: "board" }).execute();
        const boardRoleId = await insertRole({ db, name: "boarder", scopeKind: "board" });

        return bindNewKey({ db, roleId: boardRoleId, scope: { id: WORKSPACE_ID, kind: "board" } });
      },
      what: "of a board that has the workspace's id"
    },
    { code: "key_not_found", setUp: async () => MISSING_ID, what: "that does not exist" },
    {
      code: "key_not_found",
      setUp: async ({ db }) => {
        const { id } = await insertKey({ db });

        return id;
      },
      what: "without a binding"
    },
    {
      code: "escalation",
      setUp: async ({ db }) => {
        const permissions = [accessPermissions.catalogRead];
        const strongerId = await insertRole({ db, name: "stronger", permissions, scopeKind: "workspace" });

        return bindNewKey({ db, roleId: strongerId, scope: TARGET });
      },
      what: "that holds more than the manager"
    }
  ])(
    "answers $code to a manager for a key $what, and leaves it live",
    async ({ code, setUp }, { database: { db }, prepared: { act, roleId } }) => {
      const manager = await addManager(db);
      const keyId = await setUp({ db, roleId });

      const answer = await act({
        action: accessActions.keys.revoke.name,
        credential: manager.plaintext,
        input: { keyId }
      });
      const { revokedKeys } = await gatewayTables(db)
        .selectFrom("keys")
        .select((eb) => eb.cast<number>(eb.fn.countAll(), "integer").as("revokedKeys"))
        .where("revoked_at", "is not", null)
        .executeTakeFirstOrThrow();

      expect(answer).toStrictEqual(failed(code));
      expect(revokedKeys).toBe(0);
    }
  );

  itWithKeyCaller(
    "lets a manager revoke a key within what it holds, however the id is written",
    async ({ database: { db }, prepared: { act, roleId } }) => {
      const manager = await addManager(db);
      const id = await bindNewKey({ db, roleId, scope: TARGET });
      const input = { keyId: id.toUpperCase() };

      expect(await act({ action: accessActions.keys.revoke.name, credential: manager.plaintext, input })).toStrictEqual(
        keyRevoked
      );
      expect(await revokedAtOf({ db, id })).toBeInstanceOf(Date);
    }
  );

  itWithKeyCaller(
    "lets an administrator revoke a key without a binding at the instance",
    async ({ database: { db }, prepared: { act } }) => {
      const manager = await insertKey({ db });
      const admin = await instanceRoleId({ db, name: "admin" });
      await bindRole({ db, roleId: admin, scope: INSTANCE, subject: manager.subject });
      const { id } = await insertKey({ db });
      const asked = {
        action: accessActions.keys.revoke.name,
        credential: manager.plaintext,
        input: { keyId: id },
        target: "instance"
      };

      expect(await act(asked)).toStrictEqual(keyRevoked);
      expect(await revokedAtOf({ db, id })).toBeInstanceOf(Date);
    }
  );

  itWithKeyCaller.for<[string]>([[atWorkspace], ["instance"]])(
    "tells a caller without keys:manage at %s nothing about a key that does not exist",
    async ([target], { database: { db }, prepared: { act } }) => {
      const caller = await insertKey({ db });
      const permissions = [accessPermissions.bindingsManage];
      for (const scope of [TARGET, INSTANCE]) {
        const roleId = await insertRole({ db, name: `${scope.kind} binder`, permissions, scopeKind: scope.kind });
        await bindRole({ db, roleId, scope, subject: caller.subject });
      }
      const asked = {
        action: accessActions.keys.revoke.name,
        credential: caller.plaintext,
        input: { keyId: MISSING_ID },
        target
      };

      expect(await act(asked)).toStrictEqual(failed("forbidden"));
    }
  );

  itWithKeyCaller(
    "lets a manager revoke a key only where it may take away every binding of it",
    async ({ database: { db }, prepared }) => {
      const { act } = prepared;
      const tables = gatewayTables(db);
      await tables.insertInto("scope_kinds").values({ name: "board" }).execute();
      const roleWith = async (permissions: ReadonlyArray<string>) =>
        insertRole({ db, name: permissions.join(","), permissions, scopeKind: "workspace" });
      const manage = await roleWith([accessPermissions.bindingsManage, accessPermissions.keysManage]);
      const onlyBindings = await roleWith([accessPermissions.bindingsManage]);
      const onlyKeys = await roleWith([accessPermissions.keysManage]);
      const reader = await roleWith([accessPermissions.catalogRead]);
      const manager = await insertKey({ db });
      await bindRole({ db, roleId: manage, scope: TARGET, subject: manager.subject });
      const revoke = (keyId: string) =>
        act({ action: accessActions.keys.revoke.name, credential: manager.plaintext, input: { keyId } });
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
        const key = await insertKey({ db });
        const scope = { id, kind };
        await bindRole({ db, roleId: manage, scope: TARGET, subject: key.subject });
        await bindRole({ db, roleId, scope, subject: key.subject });

        if (held !== null) {
          await bindRole({ db, roleId: held, scope, subject: manager.subject });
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
      const boarder = await insertRole({
        db,
        name: "boarder",
        permissions: [accessPermissions.catalogRead],
        scopeKind: "board"
      });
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
      expect(await act({ action: accessActions.keys.revoke.name, input: { keyId: unresolved.id } })).toStrictEqual(
        keyRevoked
      );

      // The refused manager can still end the key's access at its own scope, after which the key is none of its concern.
      const { id: bindingId } = await tables
        .selectFrom("role_bindings")
        .select("id")
        .where("subject", "=", unrelated.subject)
        .where("scope_id", "=", WORKSPACE_ID)
        .executeTakeFirstOrThrow();
      const removed = await act({
        action: accessActions.bindings.revoke.name,
        credential: manager.plaintext,
        input: { bindingId }
      });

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
        permissions: [accessPermissions.bindingsManage, accessPermissions.keysManage],
        scopeKind: "workspace"
      });
      const manager = await insertKey({ db });
      const key = await insertKey({ db });
      const at = (id: string) => ({ id, kind: "workspace" });

      for (const id of [WORKSPACE_ID, first, last]) {
        await bindRole({ db, roleId: manage, scope: at(id), subject: manager.subject });
      }

      for (const id of [WORKSPACE_ID, first, refusing, last]) {
        await bindRole({ db, roleId, scope: at(id), subject: key.subject });
      }

      // A second binding at one scope, which is not asked about again.
      await bindRole({ db, roleId: manage, scope: at(first), subject: key.subject });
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
        action: accessActions.keys.revoke.name,
        credential: manager.plaintext,
        input: async () => ok({ input: { keyId: key.id } }),
        requestId: "request",
        target: atWorkspace
      });

      expect(answer).toStrictEqual(failed("forbidden"));
      // The target, the first scope and the refusing one.
      expect(openAtOnce).toStrictEqual([1, 1, 1]);
    }
  );
});
