// Only a server shows what a grant waits for, what it sees once a concurrent write commits, that the unique constraint
// refuses the same binding twice, and which rows a list or a revocation reaches.
import type { Kysely } from "kysely";
import type { z } from "zod";

import { defineEngine } from "@thresholdkit/engine";
import { anyOf, arrayAgg } from "@thresholdkit/postgres";
import { ok } from "@thresholdkit/utilities";
import { describe, expect, vi } from "vite-plus/test";

import { accessPermissions } from "../authorization/permissions";
import { workspaceTenancy, workspaces } from "../composition/composition.testUtils";
import { defineComposition } from "../composition/defineComposition";
import { defineModule } from "../composition/defineModule";
import { clockTimestamp } from "../database/expressions/columnTypes";
import { GATEWAY_SCHEMA } from "../database/gatewaySchema";
import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { array } from "../identity/expressions/array";
import { defineOwnerStore } from "../ownership/defineOwnerStore";
import { defineDoor } from "../requests/defineDoor";
import { accessActions } from "../testing/accessActions.testUtils";
import { bindRole, insertKey, insertRole, instanceRoleId } from "../testing/accessRows.testUtils";
import { BLOCKED_TIMEOUT_MS, commitWhenBlocking } from "./blockedSessions.testUtils";
import { BOARD_ID, itWithScopes } from "./ownershipScenario.testUtils";

const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const OTHER_WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const MISSING_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";
const DAY_MS = 86_400_000;
const atWorkspace = `workspace:${WORKSPACE_ID}`;

const owners = defineOwnerStore({
  ownedBy: async () => [],
  ownerOf: async () => null,
  transfer: async () => ok(),
  transferAll: async () => []
});
const pages = defineModule({
  name: "pages",
  owners: { workspace: owners },
  scopeKinds: ["instance", "workspace"]
});

type TenantRef = z.output<typeof workspaceTenancy.schema>;

// No binding action reaches the engine.
const defineTestDoor = (db: Kysely<unknown>) =>
  defineDoor({
    composition: defineComposition({ modules: [pages], structure: workspaces, tenancy: workspaceTenancy }),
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

// An instance owner, a caller bound as admin at the instance, a receiver without a role, and a workspace role.
const prepare = async ({ db, server }: { db: Kysely<unknown>; server: Kysely<unknown> }) => {
  const tables = gatewayTables(db);
  await tables.insertInto("scope_kinds").values({ name: "workspace" }).execute();
  const owner = await insertKey({ db });
  const caller = await insertKey({ db });
  const receiver = await insertKey({ db });
  await tables.insertInto("instance_owner").values({ subject: owner.subject }).execute();
  await tables
    .insertInto("role_bindings")
    .values({ role_id: await instanceRoleId({ db, name: "admin" }), scope_kind: "instance", subject: caller.subject })
    .execute();
  const { id: workspaceRoleId } = await tables
    .insertInto("roles")
    .values({ name: "editor", owner_scope_id: WORKSPACE_ID, owner_scope_kind: "workspace", scope_kind: "workspace" })
    .returning("id")
    .executeTakeFirstOrThrow();

  const door = defineTestDoor(server);
  const act = ({ action, input, target }: { action: string; input: unknown; target: string }) =>
    door.act({ action, credential: caller.plaintext, input: async () => ok({ input }), requestId: "request", target });
  const grant = ({ roleId, target }: { roleId: string; target: string }) =>
    act({ action: accessActions.bindings.grant.name, input: { roleId, subject: receiver.subject }, target });
  const receiverBindings = () =>
    tables
      .selectFrom("role_bindings")
      .select("scope_kind as scopeKind")
      .where("subject", "=", receiver.subject)
      .execute();

  return { act, caller, grant, receiver, receiverBindings, workspaceRoleId };
};

type Prepared = Awaited<ReturnType<typeof prepare>>;

const failed = (code: string) => ({ notices: [], ok: true, result: { code, ok: false } });

const revokeKey = async ({ db, id }: { db: Kysely<unknown>; id: string }) => {
  const revocation = await db.startTransaction().execute();
  await gatewayTables(revocation).updateTable("keys").set({ revoked_at: new Date() }).where("id", "=", id).execute();

  return revocation;
};

const itWithGrant = createItWithServer(({ database, server }) => prepare({ db: database.db, server: server.db }));

describe("binding grants against Postgres", () => {
  itWithGrant(
    "waits for a revocation of the caller's key, and then grants nothing",
    async ({ database: { db }, prepared }) => {
      const { caller, grant, receiverBindings, workspaceRoleId } = prepared;
      const blocker = await revokeKey({ db, id: caller.id });

      const granted = await commitWhenBlocking({
        blocker,
        db,
        work: () => grant({ roleId: workspaceRoleId, target: atWorkspace })
      });

      expect(granted).toStrictEqual(failed("forbidden"));
      expect(await receiverBindings()).toStrictEqual([]);
    }
  );

  itWithGrant(
    "waits for a revocation of the receiving key, and then grants nothing",
    async ({ database: { db }, prepared }) => {
      const { grant, receiver, receiverBindings, workspaceRoleId } = prepared;
      const blocker = await revokeKey({ db, id: receiver.id });

      const granted = await commitWhenBlocking({
        blocker,
        db,
        work: () => grant({ roleId: workspaceRoleId, target: atWorkspace })
      });

      expect(granted).toStrictEqual(failed("subject_not_found"));
      expect(await receiverBindings()).toStrictEqual([]);
    }
  );

  itWithGrant.for([
    { code: "forbidden", held: "caller" },
    { code: "subject_not_found", held: "receiver" }
  ] as const)(
    "refuses a grant when the $held key expires while the grant waits for it",
    async ({ code, held }, { database: { db }, prepared }) => {
      const { id } = prepared[held];
      const blocker = await db.startTransaction().execute();
      await gatewayTables(blocker).selectFrom("keys").select("id").where("id", "=", id).forNoKeyUpdate().execute();

      const granted = await commitWhenBlocking({
        // Expires the key after the grant's transaction has begun, so only a later clock sees it as expired.
        beforeCommit: () =>
          gatewayTables(blocker).updateTable("keys").set({ expires_at: clockTimestamp }).where("id", "=", id).execute(),
        blocker,
        db,
        work: () => prepared.grant({ roleId: prepared.workspaceRoleId, target: atWorkspace })
      });

      expect(granted).toStrictEqual(failed(code));
      expect(await prepared.receiverBindings()).toStrictEqual([]);
    }
  );

  itWithGrant("grants to a key that expires later", async ({ database: { db }, prepared }) => {
    await gatewayTables(db)
      .updateTable("keys")
      .set({ expires_at: new Date(Date.now() + DAY_MS) })
      .where("id", "=", anyOf([prepared.caller.id, prepared.receiver.id]))
      .execute();

    const granted = await prepared.grant({ roleId: prepared.workspaceRoleId, target: atWorkspace });

    expect(granted).toMatchObject({ result: { ok: true } });
  });

  itWithGrant(
    "refuses the role of a scope of another kind with the same id",
    async ({ database: { db }, prepared }) => {
      const { grant, receiverBindings } = prepared;
      const tables = gatewayTables(db);
      await tables.insertInto("scope_kinds").values({ name: "board" }).execute();
      const { id } = await tables
        .insertInto("roles")
        .values({ name: "moderator", owner_scope_id: WORKSPACE_ID, owner_scope_kind: "board", scope_kind: "workspace" })
        .returning("id")
        .executeTakeFirstOrThrow();

      expect(await grant({ roleId: id, target: atWorkspace })).toStrictEqual(failed("role_not_found"));
      expect(await receiverBindings()).toStrictEqual([]);
    }
  );

  itWithGrant(
    "refuses a role of another kind, and one that holds more than the caller",
    async ({ database: { db }, prepared }) => {
      const { grant, receiverBindings, workspaceRoleId } = prepared;
      const tables = gatewayTables(db);
      await tables.insertInto("scope_kinds").values({ name: "board" }).execute();
      const { id: boardRoleId } = await tables
        .insertInto("roles")
        .values({ name: "boarder", scope_kind: "board" })
        .returning("id")
        .executeTakeFirstOrThrow();
      // The caller, an admin, does not hold roles:manage at a workspace.
      await tables
        .insertInto("role_permissions")
        .values({ permission: accessPermissions.rolesManage, role_id: workspaceRoleId })
        .execute();

      expect(await grant({ roleId: boardRoleId, target: atWorkspace })).toStrictEqual(failed("kind_mismatch"));
      expect(await grant({ roleId: workspaceRoleId, target: atWorkspace })).toStrictEqual(failed("escalation"));
      expect(await receiverBindings()).toStrictEqual([]);
    }
  );

  itWithGrant(
    "refuses the role of a sibling workspace, and a missing role, as role_not_found",
    async ({ database: { db }, prepared }) => {
      const { grant, receiverBindings, workspaceRoleId } = prepared;
      const atSibling = `workspace:${OTHER_WORKSPACE_ID}`;

      expect(await grant({ roleId: workspaceRoleId, target: atSibling })).toStrictEqual(failed("role_not_found"));
      expect(await grant({ roleId: MISSING_ID, target: atSibling })).toStrictEqual(failed("role_not_found"));
      expect(await receiverBindings()).toStrictEqual([]);
      expect(
        await gatewayTables(db)
          .selectFrom("roles")
          .select("owner_scope_id as ownerScopeId")
          .where("id", "=", workspaceRoleId)
          .executeTakeFirst()
      ).toStrictEqual({ ownerScopeId: WORKSPACE_ID });
    }
  );

  itWithGrant(
    "refuses at the instance a caller that lost its binding while the grant waited",
    async ({ database: { db }, prepared }) => {
      const { caller, grant, receiverBindings } = prepared;
      const viewer = await instanceRoleId({ db, name: "viewer" });
      const blocker = await db.startTransaction().execute();
      await gatewayTables(blocker).selectFrom("instance_owner").select("subject").forNoKeyUpdate().execute();
      await gatewayTables(blocker).deleteFrom("role_bindings").where("subject", "=", caller.subject).execute();

      const granted = await commitWhenBlocking({
        blocker,
        db,
        statement: `select "subject" from "${GATEWAY_SCHEMA}"."instance_owner"`,
        work: () => grant({ roleId: viewer, target: "instance" })
      });

      expect(granted).toStrictEqual(failed("forbidden"));
      expect(await receiverBindings()).toStrictEqual([]);
    }
  );

  itWithGrant(
    "grants at a workspace while the instance owner's row is held",
    async ({ database: { db }, prepared }) => {
      const { grant, receiverBindings, workspaceRoleId } = prepared;
      const holder = await db.startTransaction().execute();
      await gatewayTables(holder).selectFrom("instance_owner").select("subject").forNoKeyUpdate().execute();
      const answers: unknown[] = [];
      const granted = grant({ roleId: workspaceRoleId, target: atWorkspace }).then((answer) => answers.push(answer));

      try {
        await vi.waitFor(
          () => {
            expect(answers).toMatchObject([{ result: { ok: true } }]);
          },
          { timeout: BLOCKED_TIMEOUT_MS }
        );
      } finally {
        await holder.rollback().execute();
        await Promise.allSettled([granted]);
      }

      expect(await receiverBindings()).toStrictEqual([{ scopeKind: "workspace" }]);
    }
  );

  itWithGrant("answers role_not_found when the role's delete commits first", async ({ database: { db }, prepared }) => {
    const { grant, receiverBindings, workspaceRoleId } = prepared;
    const blocker = await db.startTransaction().execute();
    await gatewayTables(blocker).deleteFrom("roles").where("id", "=", workspaceRoleId).execute();

    const granted = await commitWhenBlocking({
      blocker,
      db,
      statement: `insert into "${GATEWAY_SCHEMA}"."role_bindings"`,
      work: () => grant({ roleId: workspaceRoleId, target: atWorkspace })
    });

    expect(granted).toStrictEqual(failed("role_not_found"));
    expect(await receiverBindings()).toStrictEqual([]);
  });

  itWithGrant(
    "answers conflict for the same binding twice, also at the instance, where the scope id is null",
    async ({ database: { db }, prepared }) => {
      const { grant, workspaceRoleId } = prepared;
      const viewer = await instanceRoleId({ db, name: "viewer" });

      for (const call of [
        { roleId: workspaceRoleId, target: atWorkspace },
        { roleId: viewer, target: "instance" }
      ]) {
        expect(await grant(call)).toMatchObject({ result: { ok: true } });
        expect(await grant(call)).toStrictEqual(failed("conflict"));
      }
    }
  );
});

// Bindings around one workspace: two at it, one at a sibling, one at a scope of another kind with its id, and the
// caller's own at the instance.
const prepareBindings = async ({ db, prepared }: { db: Kysely<unknown>; prepared: Prepared }) => {
  const tables = gatewayTables(db);
  await tables.insertInto("scope_kinds").values({ name: "board" }).execute();
  const { roleIds } = await tables
    .with("added", (qb) =>
      qb
        .insertInto("roles")
        .values([
          { name: "reader", scope_kind: "workspace" },
          { name: "boarder", scope_kind: "board" }
        ])
        .returning("id")
    )
    .selectFrom("added")
    .select((eb) => arrayAgg(eb.ref("id")).as("roleIds"))
    .executeTakeFirstOrThrow();
  const [readerId = "", boarderId = ""] = roleIds;
  await tables
    .insertInto("role_permissions")
    .values({ permission: accessPermissions.catalogRead, role_id: readerId })
    .execute();
  const bind = async (binding: { role_id: string; scope_id: string; scope_kind: string; subject: string }) => {
    const { id } = await tables.insertInto("role_bindings").values(binding).returning("id").executeTakeFirstOrThrow();

    return id;
  };
  const atTarget = { scope_id: WORKSPACE_ID, scope_kind: "workspace" };
  // The role without permissions comes first, so a read that ignores the id finds it.
  const plain = await bind({ ...atTarget, role_id: prepared.workspaceRoleId, subject: "user:plain" });
  const reading = await bind({ ...atTarget, role_id: readerId, subject: "user:reading" });
  const sibling = await bind({
    role_id: readerId,
    scope_id: OTHER_WORKSPACE_ID,
    scope_kind: "workspace",
    subject: "user:sibling"
  });
  const otherKind = await bind({
    role_id: boarderId,
    scope_id: WORKSPACE_ID,
    scope_kind: "board",
    subject: "user:board"
  });
  const own = await tables
    .selectFrom("role_bindings")
    .select(["id", "role_id as roleId"])
    .where("subject", "=", prepared.caller.subject)
    .executeTakeFirstOrThrow();
  const remaining = async () => {
    const { ids } = await tables
      .selectNoFrom((eb) => array(eb.selectFrom("role_bindings").select("id").orderBy("id")).as("ids"))
      .executeTakeFirstOrThrow();

    return ids;
  };

  return { otherKind, own, plain, readerId, reading, remaining, sibling };
};

const done = (output: object) => ({ notices: [], ok: true, result: { ok: true, output } });

describe("binding lists and revocations against Postgres", () => {
  itWithGrant("lists only the bindings at exactly the target", async ({ database: { db }, prepared }) => {
    const { own, plain, readerId, reading } = await prepareBindings({ db, prepared });
    const list = (target: string) => prepared.act({ action: accessActions.bindings.list.name, input: {}, target });

    expect(await list(atWorkspace)).toStrictEqual(
      done({
        bindings: [
          { id: plain, roleId: prepared.workspaceRoleId, subject: "user:plain" },
          { id: reading, roleId: readerId, subject: "user:reading" }
        ]
      })
    );
    expect(await list("instance")).toStrictEqual(
      done({ bindings: [{ id: own.id, roleId: own.roleId, subject: prepared.caller.subject }] })
    );
  });

  itWithGrant("takes a role away at the instance", async ({ database: { db }, prepared }) => {
    const { act, receiver, receiverBindings } = prepared;
    const roleId = await instanceRoleId({ db, name: "viewer" });
    const bindingId = await bindRole({ db, roleId, scope: { kind: "instance" }, subject: receiver.subject });

    const answer = await act({ action: accessActions.bindings.revoke.name, input: { bindingId }, target: "instance" });

    expect(answer).toStrictEqual(done({}));
    expect(await receiverBindings()).toStrictEqual([]);
  });

  itWithGrant("revokes the one binding named and leaves the others", async ({ database: { db }, prepared }) => {
    const { reading, remaining } = await prepareBindings({ db, prepared });
    const before = await remaining();
    expect(before).toContain(reading);
    const revoke = () =>
      prepared.act({ action: accessActions.bindings.revoke.name, input: { bindingId: reading }, target: atWorkspace });

    expect(await revoke()).toStrictEqual(done({}));
    expect(await remaining()).toStrictEqual(before.filter((id) => id !== reading));
    expect(await revoke()).toStrictEqual(failed("binding_not_found"));
  });

  itWithGrant(
    "answers for a binding at another scope as for one that does not exist",
    async ({ database: { db }, prepared }) => {
      const { otherKind, own, plain, remaining, sibling } = await prepareBindings({ db, prepared });
      const before = await remaining();
      const revoke = ({ bindingId, target }: { bindingId: string; target: string }) =>
        prepared.act({ action: accessActions.bindings.revoke.name, input: { bindingId }, target });

      for (const bindingId of [sibling, otherKind, own.id, MISSING_ID]) {
        expect(await revoke({ bindingId, target: atWorkspace })).toStrictEqual(failed("binding_not_found"));
      }

      expect(await revoke({ bindingId: plain, target: "instance" })).toStrictEqual(failed("binding_not_found"));
      expect(await remaining()).toStrictEqual(before);
    }
  );

  itWithGrant(
    "keeps a binding whose role holds a permission the caller does not",
    async ({ database: { db }, prepared }) => {
      const { reading, remaining, sibling } = await prepareBindings({ db, prepared });
      const tables = gatewayTables(db);
      // Leaves the caller with bindings:manage only.
      await tables
        .deleteFrom("role_permissions")
        .where("role_id", "=", await instanceRoleId({ db, name: "admin" }))
        .where("permission", "<>", accessPermissions.bindingsManage)
        .execute();
      const before = await remaining();

      const revoke = (bindingId: string) =>
        prepared.act({ action: accessActions.bindings.revoke.name, input: { bindingId }, target: atWorkspace });

      expect(await revoke(reading)).toStrictEqual(failed("escalation"));
      // Its role holds the same permission. Elsewhere, it must answer like a missing one and tell nothing about it.
      expect(await revoke(sibling)).toStrictEqual(failed("binding_not_found"));
      expect(await remaining()).toStrictEqual(before);
    }
  );
});

describe("a role that a workspace owns against Postgres", () => {
  itWithScopes(
    "can be granted at a board of the workspace",
    async ({ database: { db }, prepared: { act, alice, bob } }) => {
      const owner = { id: WORKSPACE_ID, kind: "workspace" };
      const roleId = await insertRole({ db, name: "board editor", owner, scopeKind: "board" });
      const input = { roleId, subject: bob.subject };

      const answer = await act({
        action: accessActions.bindings.grant.name,
        by: alice,
        input,
        target: `board:${BOARD_ID}`
      });

      expect(answer).toMatchObject({ result: { ok: true } });
    }
  );
});
