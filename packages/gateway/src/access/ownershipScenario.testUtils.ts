import { defineEngine } from "@thresholdkit/engine";
import { arrayAgg, anyOf, jsonObjectAgg } from "@thresholdkit/postgres";
import { type Nullable, nook, ok, createCommands, type ReadonlyList } from "@thresholdkit/utilities";
import { type Kysely, type KyselyPlugin, type OperationNode, SelectQueryNode, type Transaction } from "kysely";
import { z } from "zod";

import { accessPermissions } from "../authorization/permissions";
import { actionClasses } from "../composition/actionClasses";
import { workspaceTenancy } from "../composition/composition.testUtils";
import { createRouter } from "../composition/createRouter";
import { type Policy, defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { defineComposition } from "../composition/defineComposition";
import { defineModule } from "../composition/defineModule";
import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { createKey } from "../identity/keyFormat";
import { type Subject, subjectSchema } from "../identity/subject";
import { defineOwnerStore, ownershipErrors } from "../ownership/defineOwnerStore";
import { defineDoor } from "../requests/defineDoor";
import { writeTransaction } from "../shared/writeTransaction";
import { INSTANCE_KIND, defineStructure } from "../structure/defineStructure";
import { accessActions } from "../testing/accessActions.testUtils";
import { sessionIdOf, waitForBlocked } from "./blockedSessions.testUtils";
import { checkNewOwner, newOwnerErrors } from "./checkNewOwner";

export const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
export const OTHER_WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
export const BOARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";
export const CAROLS_BOARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f03";
export const OUTSIDE_BOARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f04";
export const atWorkspace = `workspace:${WORKSPACE_ID}`;
export const atCarolsBoard = `board:${CAROLS_BOARD_ID}`;
export const CARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f05";
export const NEW_WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f06";
// The chain of an action at carol's board, where cards are created.
const carolsBoardChain = [
  { id: CAROLS_BOARD_ID, kind: "board" },
  { id: WORKSPACE_ID, kind: "workspace" },
  { kind: INSTANCE_KIND }
] as const;
export const SCOPE_KINDS = ["instance", "workspace", "board", "card"] as const;

// The tables that the app of this test keeps its owners in.
type Scopes = {
  boards: { id: string; owner: string; workspace_id: string };
  cards: { board_id: string; id: string; owner: string; workspace_id: string };
  workspaces: { id: string; owner: string };
};

// The column of a card that names the scope of each kind that contains it.
const CARD_SCOPE_COLUMNS = new Map<string, "board_id" | "workspace_id">([
  ["board", "board_id"],
  ["workspace", "workspace_id"]
]);

export const scopesOf = (db: Kysely<unknown>) => db.$extendTables<Scopes>();

type Pause = (tx: Transaction<unknown>) => Promise<void>;
// Set by a test to hold a transaction open, or to learn its session, at a point that only its stores or actions see.
export type Pauses = {
  admitted?: () => Promise<void>;
  created?: Pause;
  ownedBy?: Pause;
  transfer?: Pause;
  transferAll?: Pause;
};

const transferred = (rows: readonly unknown[]) =>
  rows.length === 0 ? nook({ code: ownershipErrors.ownerChanged.code }) : ok();

const toSubject = (row: { owner: string } | undefined) => (row === undefined ? null : subjectSchema.parse(row.owner));

const defineWorkspaceOwners = () =>
  defineOwnerStore({
    ownedBy: async ({ db, subjects }) => {
      const { ids } = await scopesOf(db)
        .selectFrom("workspaces")
        .select((eb) => arrayAgg(eb.ref("id")).as("ids"))
        .where("owner", "=", anyOf(subjects))
        .executeTakeFirstOrThrow();

      return ids;
    },
    ownerOf: async ({ db, scopeId }) =>
      toSubject(
        await scopesOf(db).selectFrom("workspaces").select("owner").where("id", "=", scopeId).executeTakeFirst()
      ),
    transfer: async ({ from, scopeId, to, tx }) =>
      transferred(
        await scopesOf(tx)
          .updateTable("workspaces")
          .set({ owner: to })
          .where("id", "=", scopeId)
          .where("owner", "=", from)
          .returning("id")
          .execute()
      ),
    // A workspace is inside no other scope than the instance.
    transferAll: async ({ previousOwners, to, tx, within }) => {
      if (within !== null) {
        return [];
      }

      const { ids } = await scopesOf(tx)
        .with("moved", (qb) =>
          qb.updateTable("workspaces").set({ owner: to }).where("owner", "=", anyOf(previousOwners)).returning("id")
        )
        .selectFrom("moved")
        .select((eb) => arrayAgg(eb.ref("id")).as("ids"))
        .executeTakeFirstOrThrow();

      return ids;
    }
  });

const defineBoardOwners = (pauses: Pauses) =>
  defineOwnerStore({
    ownedBy: async ({ db, subjects }) => {
      // Only `keys.revoke` asks here inside a transaction, after it has revoked the key.
      if (db.isTransaction) {
        await pauses.ownedBy?.(db as Transaction<unknown>);
      }

      const { ids } = await scopesOf(db)
        .selectFrom("boards")
        .select((eb) => arrayAgg(eb.ref("id")).as("ids"))
        .where("owner", "=", anyOf(subjects))
        .executeTakeFirstOrThrow();

      return ids;
    },
    ownerOf: async ({ db, scopeId }) =>
      toSubject(await scopesOf(db).selectFrom("boards").select("owner").where("id", "=", scopeId).executeTakeFirst()),
    transfer: async ({ from, scopeId, to, tx }) => {
      await pauses.transfer?.(tx);

      return transferred(
        await scopesOf(tx)
          .updateTable("boards")
          .set({ owner: to })
          .where("id", "=", scopeId)
          .where("owner", "=", from)
          .returning("id")
          .execute()
      );
    },
    transferAll: async ({ previousOwners, to, tx, within }) => {
      await pauses.transferAll?.(tx);
      let move = scopesOf(tx).updateTable("boards").set({ owner: to }).where("owner", "=", anyOf(previousOwners));

      if (within !== null) {
        // Only a workspace contains boards, and another scope may have the same id.
        if (within.kind !== "workspace") {
          return [];
        }

        move = move.where("workspace_id", "=", within.id);
      }

      const { ids } = await scopesOf(tx)
        .with("moved", () => move.returning("id"))
        .selectFrom("moved")
        .select((eb) => arrayAgg(eb.ref("id")).as("ids"))
        .executeTakeFirstOrThrow();

      return ids;
    }
  });

type TenantRef = z.output<typeof workspaceTenancy.schema>;

const defineCardOwners = () =>
  defineOwnerStore({
    ownedBy: async ({ db, subjects }) => {
      const { ids } = await scopesOf(db)
        .selectFrom("cards")
        .select((eb) => arrayAgg(eb.ref("id")).as("ids"))
        .where("owner", "=", anyOf(subjects))
        .executeTakeFirstOrThrow();

      return ids;
    },
    ownerOf: async ({ db, scopeId }) =>
      toSubject(await scopesOf(db).selectFrom("cards").select("owner").where("id", "=", scopeId).executeTakeFirst()),
    transfer: async ({ from, scopeId, to, tx }) =>
      transferred(
        await scopesOf(tx)
          .updateTable("cards")
          .set({ owner: to })
          .where("id", "=", scopeId)
          .where("owner", "=", from)
          .returning("id")
          .execute()
      ),
    transferAll: async ({ previousOwners, to, tx, within }) => {
      let move = scopesOf(tx).updateTable("cards").set({ owner: to }).where("owner", "=", anyOf(previousOwners));

      if (within !== null) {
        const column = CARD_SCOPE_COLUMNS.get(within.kind);

        if (column === undefined) {
          return [];
        }

        move = move.where(column, "=", within.id);
      }

      const { ids } = await scopesOf(tx)
        .with("moved", () => move.returning("id"))
        .selectFrom("moved")
        .select((eb) => arrayAgg(eb.ref("id")).as("ids"))
        .executeTakeFirstOrThrow();

      return ids;
    }
  });

export const defineScopeOwners = (pauses: Pauses) => ({
  board: defineBoardOwners(pauses),
  card: defineCardOwners(),
  workspace: defineWorkspaceOwners()
});

const structure = defineStructure<TenantRef, (typeof SCOPE_KINDS)[number]>({
  membershipKind: "workspace",
  resolve: async ({ db, scope }) => {
    const instance = { kind: INSTANCE_KIND } as const;
    const target = { kind: "instance" } as const;

    if (scope.kind === INSTANCE_KIND) {
      return ok({ resolution: { chain: [instance], target } });
    }

    if (scope.kind === "workspace") {
      return ok({ resolution: { chain: [scope, instance], target } });
    }

    const board = await scopesOf(db)
      .selectFrom("boards")
      .select("workspace_id as workspaceId")
      .where("id", "=", "id" in scope ? scope.id : "")
      .executeTakeFirst();

    return board === undefined
      ? nook({ code: "scope_unavailable" })
      : ok({ resolution: { chain: [scope, { id: board.workspaceId, kind: "workspace" }, instance], target } });
  },
  scopeKinds: SCOPE_KINDS
});

const createInput = z.strictObject({ owner: subjectSchema });

// What an action of a module does to create a scope: a card at a board, or a workspace at the instance.
const defineCreate = ({ pauses, policy }: { pauses: Pauses; policy: Policy<typeof accessPermissions.keysManage> }) =>
  defineAction({
    class: actionClasses.management,
    errors: newOwnerErrors.all(),
    input: createInput,
    output: z.object({}),
    policy,
    run: async ({ context, input: { owner } }) => {
      await pauses.admitted?.();
      const [target] = context.resolution.chain;
      const created = await writeTransaction({
        db: context.db,
        run: async (tx) => {
          const checked = await context.checkNewOwner({ memberOf: [], owner, tx });

          if (!checked.ok) {
            return checked;
          }

          const insert =
            target.kind === "board"
              ? scopesOf(tx)
                  .insertInto("cards")
                  .values({ board_id: target.id, id: CARD_ID, owner, workspace_id: WORKSPACE_ID })
              : scopesOf(tx).insertInto("workspaces").values({ id: NEW_WORKSPACE_ID, owner });
          await insert.execute();

          await pauses.created?.(tx);

          return ok();
        }
      });

      return created.ok ? ok({ output: {} }) : created;
    },
    summary: "A test action."
  });

const defineScopeActions = (pauses: Pauses) =>
  defineActions({
    actions: {
      createAsManager: defineCreate({ pauses, policy: { permission: accessPermissions.keysManage } }),
      createAsOwner: defineCreate({ pauses, policy: { owner: true } })
    },
    commands: createCommands("scopes", ["createAsManager", "createAsOwner"])
  });

const defineScopeModule = (pauses: Pauses) => {
  const actions = defineScopeActions(pauses);

  return defineModule({
    actions,
    name: "pages",
    owners: defineScopeOwners(pauses),
    router: createRouter((router) =>
      router.post("/managed", actions.createAsManager).post("/owned", actions.createAsOwner)
    ),
    scopeKinds: SCOPE_KINDS
  });
};

// No ownership action reaches the engine.
const defineTestDoor = ({ db, pauses }: { db: Kysely<unknown>; pauses: Pauses }) =>
  defineDoor({
    composition: defineComposition({
      modules: [defineScopeModule(pauses)],
      structure,
      tenancy: workspaceTenancy
    }),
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

  return { id, plaintext, subject: subjectSchema.parse(`key:${id}`) };
};

export type Key = Awaited<ReturnType<typeof insertKey>>;

const createScopeTables = async (db: Kysely<unknown>) => {
  await db.schema
    .createTable("workspaces")
    .addColumn("id", "uuid", (column) => column.primaryKey())
    .addColumn("owner", "varchar(64)", (column) => column.notNull())
    .execute();
  await db.schema
    .createTable("boards")
    .addColumn("id", "uuid", (column) => column.primaryKey())
    .addColumn("workspace_id", "uuid", (column) => column.notNull())
    .addColumn("owner", "varchar(64)", (column) => column.notNull())
    .execute();
  await db.schema
    .createTable("cards")
    .addColumn("id", "uuid", (column) => column.primaryKey())
    .addColumn("board_id", "uuid", (column) => column.notNull())
    .addColumn("workspace_id", "uuid", (column) => column.notNull())
    .addColumn("owner", "varchar(64)", (column) => column.notNull())
    .execute();
};

// Gives each key a role without permissions at the scope, which makes it a member there.
export const addMembers = async ({
  db,
  members,
  scopeId,
  scopeKind
}: {
  db: Kysely<unknown>;
  members: ReadonlyList<Key>;
  scopeId: Nullable<string>;
  scopeKind: "board" | "instance" | "workspace";
}) => {
  const tables = gatewayTables(db);
  const { id } = await tables
    .insertInto("roles")
    .values({ name: `member ${scopeId ?? scopeKind}`, scope_kind: scopeKind })
    .returning("id")
    .executeTakeFirstOrThrow();
  await tables
    .insertInto("role_bindings")
    .values(members.map(({ subject }) => ({ role_id: id, scope_id: scopeId, scope_kind: scopeKind, subject })))
    .execute();
};

// An instance owner, `alice` who owns a workspace, its board and a board elsewhere, and `carol` who owns a board in
// alice's workspace. All three are members of the workspace and of its boards.
export const prepare = async ({ db, server }: { db: Kysely<unknown>; server: Kysely<unknown> }) => {
  await createScopeTables(db);
  await gatewayTables(db)
    .insertInto("scope_kinds")
    .values([{ name: "workspace" }, { name: "board" }, { name: "card" }])
    .execute();
  const root = await insertKey(db);
  const alice = await insertKey(db);
  const bob = await insertKey(db);
  const carol = await insertKey(db);
  await gatewayTables(db).insertInto("instance_owner").values({ subject: root.subject }).execute();
  await scopesOf(db)
    .insertInto("workspaces")
    .values([
      { id: WORKSPACE_ID, owner: alice.subject },
      { id: OTHER_WORKSPACE_ID, owner: root.subject }
    ])
    .execute();
  await scopesOf(db)
    .insertInto("boards")
    .values([
      { id: BOARD_ID, owner: alice.subject, workspace_id: WORKSPACE_ID },
      { id: CAROLS_BOARD_ID, owner: carol.subject, workspace_id: WORKSPACE_ID },
      { id: OUTSIDE_BOARD_ID, owner: alice.subject, workspace_id: OTHER_WORKSPACE_ID }
    ])
    .execute();
  const members = [alice, bob, carol];
  await addMembers({ db, members, scopeId: WORKSPACE_ID, scopeKind: "workspace" });
  await addMembers({ db, members, scopeId: BOARD_ID, scopeKind: "board" });
  await addMembers({ db, members: [alice, bob], scopeId: CAROLS_BOARD_ID, scopeKind: "board" });

  const pauses: Pauses = {};
  const actOn =
    (handle: Kysely<unknown>) =>
    async ({ action, by, input, target }: { action: string; by: Key; input: unknown; target: string }) =>
      defineTestDoor({ db: handle, pauses }).act({
        action,
        credential: by.plaintext,
        input: async () => ok({ input }),
        requestId: "request",
        target
      });
  const act = actOn(server);
  const transferOn =
    (handle: Kysely<unknown>) =>
    async ({ by, target = atWorkspace, to }: { by: Key; target?: string; to: Subject }) =>
      actOn(handle)({ action: accessActions.ownership.transfer.name, by, input: { to }, target });
  const transfer = transferOn(server);
  const revoke = async ({ by, key }: { by: Key; key: Key }) =>
    act({ action: accessActions.keys.revoke.name, by, input: { keyId: key.id }, target: "instance" });
  // The owner of every scope, by the scope's id.
  const owners = async () => {
    const { byScope } = await scopesOf(db)
      .selectFrom((eb) =>
        eb
          .selectFrom("workspaces")
          .select(["id", "owner"])
          .unionAll(eb.selectFrom("boards").select(["id", "owner"]))
          .unionAll(eb.selectFrom("cards").select(["id", "owner"]))
          .as("scopes")
      )
      .select((eb) => jsonObjectAgg({ key: eb.ref("id"), value: eb.ref("owner") }).as("byScope"))
      .executeTakeFirstOrThrow();

    return byScope;
  };
  // What an action at carol's board does to give a new card to `owner`. `beforeCommit` runs after the insert.
  const createCard = async ({ beforeCommit, by, owner }: { beforeCommit?: Pause; by: Key; owner: Subject }) =>
    writeTransaction({
      db: server,
      run: async (tx) => {
        const checked = await checkNewOwner({
          chain: carolsBoardChain,
          memberOf: [carolsBoardChain[0]],
          owner,
          owners: defineScopeOwners(pauses),
          principal: by.subject,
          scopeKinds: SCOPE_KINDS,
          // Asked of no action, so there is no policy that could refuse.
          stillAllowed: async () => true,
          tx
        });

        if (!checked.ok) {
          return checked;
        }

        await scopesOf(tx)
          .insertInto("cards")
          .values({ board_id: CAROLS_BOARD_ID, id: CARD_ID, owner, workspace_id: WORKSPACE_ID })
          .execute();
        await beforeCommit?.(tx);

        return ok();
      }
    });

  const createScope = async ({
    action = "scopes.createAsOwner",
    by,
    owner = by.subject,
    target = atCarolsBoard
  }: {
    action?: "scopes.createAsManager" | "scopes.createAsOwner";
    by: Key;
    owner?: Subject;
    target?: string;
  }) => act({ action, by, input: { owner }, target });

  return { act, alice, bob, carol, createCard, createScope, owners, pauses, revoke, root, transfer, transferOn };
};

export const failed = (code: string) => ({ notices: [], ok: true, result: { code, ok: false } });
export const done = { notices: [], ok: true, result: { ok: true, output: {} } };

// A point where one transaction stops until the test lets it go on.
export const createHold = () => {
  const reached = Promise.withResolvers<number>();
  const released = Promise.withResolvers<void>();
  const stopAt = async (pid: number) => {
    reached.resolve(pid);
    await released.promise;
  };

  return {
    reached: reached.promise,
    release: () => released.resolve(),
    stop: async (tx: Transaction<unknown>) => stopAt(await sessionIdOf(tx)),
    stopAt
  };
};

type Hold = ReturnType<typeof createHold>;

// Runs `second` while `first` is held, until `second` waits for it, then lets both finish.
export const raceWhileHeld = async <First, Second>({
  db,
  first,
  hold,
  second
}: {
  db: Kysely<unknown>;
  first: () => Promise<First>;
  hold: Hold;
  second: () => Promise<Second>;
}) => {
  const running: Promise<unknown>[] = [];

  try {
    const firstAnswer = first();
    running.push(firstAnswer);
    const pid = await hold.reached;
    const secondAnswer = second();
    running.push(secondAnswer);
    await waitForBlocked({ db, pid });
    hold.release();

    return { first: await firstAnswer, second: await secondAnswer };
  } finally {
    // Also before the database is dropped, when the wait has failed.
    hold.release();
    await Promise.allSettled(running);
  }
};

const locksRows = (node: OperationNode) =>
  SelectQueryNode.is(node) && node.endModifiers?.some(({ modifier }) => modifier === "ForNoKeyUpdate") === true;

// Holds a transfer once it has locked both keys: everything is written and nothing is committed. The session is learned
// from a store, which is given the transaction before the keys are locked.
export const holdAfterKeyLock = ({ db, pauses }: { db: Kysely<unknown>; pauses: Pauses }) => {
  const hold = createHold();
  const keyLocks = new WeakSet<object>();
  let session = 0;
  const learn = async (tx: Transaction<unknown>) => {
    session = await sessionIdOf(tx);
  };
  pauses.transfer = learn;
  pauses.transferAll = learn;
  const plugin: KyselyPlugin = {
    transformQuery: ({ node, queryId }) => {
      if (SelectQueryNode.is(node) && node.with?.expressions.some(({ expression }) => locksRows(expression))) {
        keyLocks.add(queryId);
      }

      return node;
    },
    transformResult: async ({ queryId, result }) => {
      if (keyLocks.has(queryId)) {
        // Only the held transfer: what runs beside it must not learn a session or stop here.
        delete pauses.transfer;
        delete pauses.transferAll;
        await hold.stopAt(session);
      }

      return result;
    }
  };

  return { held: db.withPlugin(plugin), hold };
};

export const itWithScopes = createItWithServer(({ database, server }) =>
  prepare({ db: database.db, server: server.db })
);
