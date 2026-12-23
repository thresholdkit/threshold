// Only a server shows which scopes a bulk move reaches, and how a transfer serializes with another transfer, with a
// revocation and with the creation of a scope: what waits for what, what is seen afterwards, and that no mix of them
// deadlocks.
import { defineEngine } from "@thresholdkit/engine";
import { prepareStorage } from "@thresholdkit/postgres";
import { createItWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { type Nullable, nook, ok, unique } from "@thresholdkit/utilities";
import { type Kysely, type KyselyPlugin, SelectQueryNode, type Transaction } from "kysely";
import { describe, expect } from "vite-plus/test";
import { z } from "zod";

import { accessPermissions } from "../authorization/permissions";
import { workspaceTenancy } from "../composition/composition.testUtils";
import { type Policy, defineAction } from "../composition/defineAction";
import { defineThresholdModule } from "../composition/defineThresholdModule";
import { gatewayTables } from "../database/gatewayTables";
import { gatewayTrack } from "../database/gatewayTrack";
import { createKey } from "../identity/keyFormat";
import { type Subject, subjectSchema } from "../identity/subject";
import { defineOwnerStore, ownershipErrorCodes } from "../ownership/defineOwnerStore";
import { instanceOwnerStore } from "../ownership/instanceOwnerStore";
import { lockInstance } from "../ownership/lockInstance";
import { defineDoor } from "../requests/defineDoor";
import { writeTransaction } from "../shared/writeTransaction";
import { INSTANCE_KIND, defineStructure } from "../structure/defineStructure";
import { commitWhenBlocking, sessionIdOf, waitForBlocked } from "./blockedSessions.testUtils";
import { checkNewOwner } from "./checkNewOwner";

const WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";
const OTHER_WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f01";
const BOARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f02";
const CAROLS_BOARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f03";
const OUTSIDE_BOARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f04";
const atWorkspace = `workspace:${WORKSPACE_ID}`;
const atCarolsBoard = `board:${CAROLS_BOARD_ID}`;
const CARD_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f05";
const NEW_WORKSPACE_ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f06";
// The chain of an action at carol's board, where cards are created.
const carolsBoardChain = [
  { id: CAROLS_BOARD_ID, kind: "board" },
  { id: WORKSPACE_ID, kind: "workspace" },
  { kind: INSTANCE_KIND }
] as const;
const SCOPE_KINDS = ["instance", "workspace", "board", "card"] as const;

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

const scopesOf = (db: Kysely<unknown>) => db.$extendTables<Scopes>();

type Pause = (tx: Transaction<unknown>) => Promise<void>;
// Set by a test to hold a transaction open, or to learn its session, at a point that only its stores or actions see.
type Pauses = {
  admitted?: () => Promise<void>;
  created?: Pause;
  ownedBy?: Pause;
  transfer?: Pause;
  transferAll?: Pause;
};

const transferred = (rows: readonly unknown[]) =>
  rows.length === 0 ? nook({ code: ownershipErrorCodes.ownerChanged }) : ok();

const toSubject = (row: { owner: string } | undefined) => (row === undefined ? null : subjectSchema.parse(row.owner));

const defineWorkspaceOwners = () =>
  defineOwnerStore({
    ownedBy: async ({ db, subject }) => {
      const rows = await scopesOf(db).selectFrom("workspaces").select("id").where("owner", "=", subject).execute();

      return rows.map(({ id }) => id);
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
    transferAll: async ({ from, to, tx, within }) => {
      if (within !== null) {
        return [];
      }

      const rows = await scopesOf(tx)
        .updateTable("workspaces")
        .set({ owner: to })
        .where("owner", "=", from)
        .returning("id")
        .execute();

      return rows.map(({ id }) => id);
    }
  });

const defineBoardOwners = (pauses: Pauses) =>
  defineOwnerStore({
    ownedBy: async ({ db, subject }) => {
      // Only `keys.revoke` asks here inside a transaction, after it has revoked the key.
      if (db.isTransaction) {
        await pauses.ownedBy?.(db as Transaction<unknown>);
      }

      const rows = await scopesOf(db).selectFrom("boards").select("id").where("owner", "=", subject).execute();

      return rows.map(({ id }) => id);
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
    transferAll: async ({ from, to, tx, within }) => {
      await pauses.transferAll?.(tx);
      let move = scopesOf(tx).updateTable("boards").set({ owner: to }).where("owner", "=", from);

      if (within !== null) {
        // Only a workspace contains boards, and another scope may have the same id.
        if (within.kind !== "workspace") {
          return [];
        }

        move = move.where("workspace_id", "=", within.id);
      }

      const rows = await move.returning("id").execute();

      return rows.map(({ id }) => id);
    }
  });

type TenantRef = z.output<typeof workspaceTenancy.schema>;

const defineCardOwners = () =>
  defineOwnerStore({
    ownedBy: async ({ db, subject }) => {
      const rows = await scopesOf(db).selectFrom("cards").select("id").where("owner", "=", subject).execute();

      return rows.map(({ id }) => id);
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
    transferAll: async ({ from, to, tx, within }) => {
      let move = scopesOf(tx).updateTable("cards").set({ owner: to }).where("owner", "=", from);

      if (within !== null) {
        const column = CARD_SCOPE_COLUMNS.get(within.kind);

        if (column === undefined) {
          return [];
        }

        move = move.where(column, "=", within.id);
      }

      const rows = await move.returning("id").execute();

      return rows.map(({ id }) => id);
    }
  });

const defineScopeOwners = (pauses: Pauses) => ({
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
      .select("workspace_id")
      .where("id", "=", "id" in scope ? scope.id : "")
      .executeTakeFirst();

    return board === undefined
      ? nook({ code: "scope_unavailable" })
      : ok({ resolution: { chain: [scope, { id: board.workspace_id, kind: "workspace" }, instance], target } });
  },
  scopeKinds: SCOPE_KINDS
});

const createInput = z.strictObject({ owner: subjectSchema });

// What an action of a module does to create a scope: a card at a board, or a workspace at the instance.
const defineCreate = ({ pauses, policy }: { pauses: Pauses; policy: Policy<typeof accessPermissions.keysManage> }) =>
  defineAction({
    class: "management",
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
    }
  });

// No ownership action reaches the engine.
const defineTestDoor = ({ db, pauses }: { db: Kysely<unknown>; pauses: Pauses }) =>
  defineDoor({
    composition: {
      modules: [
        defineThresholdModule({
          actions: {
            "scopes.createAsManager": defineCreate({ pauses, policy: { permission: accessPermissions.keysManage } }),
            "scopes.createAsOwner": defineCreate({ pauses, policy: { owner: true } })
          },
          name: "pages",
          owners: defineScopeOwners(pauses),
          scopeKinds: SCOPE_KINDS
        })
      ],
      structure,
      tenancy: workspaceTenancy
    },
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

type Key = Awaited<ReturnType<typeof insertKey>>;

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
const addMembers = async ({
  db,
  members,
  scopeId,
  scopeKind
}: {
  db: Kysely<unknown>;
  members: readonly Key[];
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
const prepare = async (db: Kysely<unknown>) => {
  expect(await prepareStorage({ components: [gatewayTrack], db, mode: "apply", scoping: null })).toMatchObject({
    ok: true
  });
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
        input,
        requestId: "request",
        target
      });
  const act = actOn(db);
  const transferOn =
    (handle: Kysely<unknown>) =>
    async ({ by, target = atWorkspace, to }: { by: Key; target?: string; to: Subject }) =>
      actOn(handle)({ action: "ownership.transfer", by, input: { to }, target });
  const transfer = transferOn(db);
  const revoke = async ({ by, key }: { by: Key; key: Key }) =>
    act({ action: "keys.revoke", by, input: { keyId: key.id }, target: "instance" });
  const owners = async () => {
    const workspaces = await scopesOf(db).selectFrom("workspaces").select(["id", "owner"]).execute();
    const boards = await scopesOf(db).selectFrom("boards").select(["id", "owner"]).execute();
    const cards = await scopesOf(db).selectFrom("cards").select(["id", "owner"]).execute();

    return Object.fromEntries([...workspaces, ...boards, ...cards].map(({ id, owner }) => [id, owner]));
  };
  // What an action at carol's board does to give a new card to `owner`. `beforeCommit` runs after the insert.
  const createCard = async ({ beforeCommit, by, owner }: { beforeCommit?: Pause; by: Key; owner: Subject }) =>
    writeTransaction({
      db,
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

  return { alice, bob, carol, createCard, createScope, owners, pauses, revoke, root, transfer, transferOn };
};

const failed = (code: string) => ({ notices: [], ok: true, result: { code, ok: false } });
const done = { notices: [], ok: true, result: { ok: true, output: {} } };

// A point where one transaction stops until the test lets it go on.
const createHold = () => {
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
const raceWhileHeld = async <First, Second>({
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

// Holds a transfer once it has locked both keys: everything is written and nothing is committed. The session is learned
// from a store, which is given the transaction before the keys are locked.
const holdAfterKeyLock = ({ db, pauses }: { db: Kysely<unknown>; pauses: Pauses }) => {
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
      if (SelectQueryNode.is(node) && node.endModifiers?.some(({ modifier }) => modifier === "ForNoKeyUpdate")) {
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

const itWithScopes = createItWithDatabase(({ db }) => prepare(db));

// Holds a transfer of a board before its write, and runs `meanwhile` there.
const runWhileBoardTransferIsHeld = async ({
  meanwhile,
  pauses,
  transfer
}: {
  meanwhile: () => Promise<unknown>;
  pauses: Pauses;
  transfer: () => Promise<unknown>;
}) => {
  const hold = createHold();
  pauses.transfer = async (tx) => {
    delete pauses.transfer;
    await hold.stop(tx);
  };
  const answer = transfer();

  try {
    await hold.reached;
    await meanwhile();
  } finally {
    hold.release();
    await Promise.allSettled([answer]);
  }

  return answer;
};

const unbind = async ({ db, key, scopeKind }: { db: Kysely<unknown>; key: Key; scopeKind: string }) =>
  gatewayTables(db)
    .deleteFrom("role_bindings")
    .where("subject", "=", key.subject)
    .where("scope_kind", "=", scopeKind)
    .execute();

describe("ownership transfers against Postgres", () => {
  itWithScopes(
    "moves the workspace with the boards that its old owner held in it, and no other",
    async ({ database: { db }, prepared: { alice, bob, carol, owners, root, transfer } }) => {
      // Another key that expires says nothing about the new owner's.
      await gatewayTables(db)
        .updateTable("keys")
        .set({ expires_at: new Date("2099-01-01T00:00:00Z") })
        .where("id", "=", carol.id)
        .execute();

      expect(await transfer({ by: alice, to: bob.subject })).toStrictEqual(done);
      expect(await owners()).toStrictEqual({
        [BOARD_ID]: bob.subject,
        [CAROLS_BOARD_ID]: carol.subject,
        [OTHER_WORKSPACE_ID]: root.subject,
        [OUTSIDE_BOARD_ID]: alice.subject,
        [WORKSPACE_ID]: bob.subject
      });
    }
  );

  itWithScopes(
    "lets one of two transfers of the same scope win",
    async ({ database: { db }, prepared: { alice, bob, carol, owners, pauses, transfer } }) => {
      const hold = createHold();
      const target = `board:${BOARD_ID}`;
      pauses.transfer = async (tx) => {
        delete pauses.transfer;
        await hold.stop(tx);
      };

      const answers = await raceWhileHeld({
        db,
        first: async () => transfer({ by: alice, target, to: bob.subject }),
        hold,
        second: async () => transfer({ by: alice, target, to: carol.subject })
      });

      expect(answers).toStrictEqual({ first: done, second: failed("owner_changed") });
      expect(await owners()).toMatchObject({ [BOARD_ID]: bob.subject });
    }
  );

  itWithScopes(
    "refuses the new owner whose revocation started first",
    async ({ database: { db }, prepared: { alice, bob, owners, pauses, revoke, root, transfer } }) => {
      const hold = createHold();
      pauses.ownedBy = hold.stop;

      const answers = await raceWhileHeld({
        db,
        first: async () => revoke({ by: root, key: bob }),
        hold,
        second: async () => transfer({ by: alice, to: bob.subject })
      });

      expect(answers).toStrictEqual({ first: done, second: failed("owner_inactive") });
      expect(await owners()).toMatchObject({ [BOARD_ID]: alice.subject, [WORKSPACE_ID]: alice.subject });
    }
  );

  itWithScopes(
    "keeps the key of the new owner whose revocation started during the transfer",
    async ({ database: { db }, prepared: { alice, bob, owners, pauses, revoke, root, transferOn } }) => {
      const { held, hold } = holdAfterKeyLock({ db, pauses });

      const answers = await raceWhileHeld({
        db,
        first: async () => transferOn(held)({ by: alice, target: `board:${BOARD_ID}`, to: bob.subject }),
        hold,
        second: async () => revoke({ by: root, key: bob })
      });

      expect(answers).toStrictEqual({ first: done, second: failed("owner_key") });
      expect(await owners()).toMatchObject({ [BOARD_ID]: bob.subject });
      expect(
        await gatewayTables(db).selectFrom("keys").select("revoked_at").where("id", "=", bob.id).execute()
      ).toStrictEqual([{ revoked_at: null }]);
    }
  );

  itWithScopes(
    "moves a board that was given to the old owner while the workspace's transfer waited",
    async ({ database: { db }, prepared: { alice, bob, carol, owners, pauses, transfer } }) => {
      const hold = createHold();
      pauses.transfer = async (tx) => {
        delete pauses.transfer;
        await hold.stop(tx);
      };

      const answers = await raceWhileHeld({
        db,
        first: async () => transfer({ by: carol, target: atCarolsBoard, to: alice.subject }),
        hold,
        second: async () => transfer({ by: alice, to: bob.subject })
      });

      expect(answers).toStrictEqual({ first: done, second: done });
      expect(await owners()).toMatchObject({ [CAROLS_BOARD_ID]: bob.subject, [WORKSPACE_ID]: bob.subject });
    }
  );

  itWithScopes(
    "refuses to give the old owner a board once the workspace's transfer is under way",
    async ({ database: { db }, prepared: { alice, bob, carol, owners, pauses, transfer, transferOn } }) => {
      const { held, hold } = holdAfterKeyLock({ db, pauses });

      const answers = await raceWhileHeld({
        db,
        first: async () => transferOn(held)({ by: alice, to: bob.subject }),
        hold,
        second: async () => transfer({ by: carol, target: atCarolsBoard, to: alice.subject })
      });

      expect(answers).toStrictEqual({ first: done, second: failed("owner_changed") });
      expect(await owners()).toMatchObject({ [CAROLS_BOARD_ID]: carol.subject, [WORKSPACE_ID]: bob.subject });
    }
  );

  itWithScopes(
    "moves a card that was being created on another's board while the workspace changed hands",
    async ({ database: { db }, prepared: { alice, bob, carol, createCard, owners, transfer } }) => {
      const hold = createHold();

      const answers = await raceWhileHeld({
        db,
        first: async () => createCard({ beforeCommit: hold.stop, by: carol, owner: alice.subject }),
        hold,
        second: async () => transfer({ by: alice, to: bob.subject })
      });

      expect(answers).toStrictEqual({ first: { ok: true }, second: done });
      expect(await owners()).toMatchObject({ [CARD_ID]: bob.subject, [CAROLS_BOARD_ID]: carol.subject });
    }
  );

  itWithScopes(
    "refuses to create a card for the old owner once the workspace's transfer is under way",
    async ({ database: { db }, prepared: { alice, bob, carol, createCard, owners, pauses, transferOn } }) => {
      const { held, hold } = holdAfterKeyLock({ db, pauses });

      const answers = await raceWhileHeld({
        db,
        first: async () => transferOn(held)({ by: alice, to: bob.subject }),
        hold,
        second: async () => createCard({ by: carol, owner: alice.subject })
      });

      expect(answers).toStrictEqual({ first: done, second: { code: "owner_changed", ok: false } });
      expect(await owners()).not.toHaveProperty(CARD_ID);
    }
  );

  itWithScopes(
    "refuses a caller whose key was revoked while the transfer waited",
    async ({ database: { db }, prepared: { alice, bob, owners, transfer } }) => {
      const blocker = await db.startTransaction().execute();
      await gatewayTables(blocker)
        .updateTable("keys")
        .set({ revoked_at: new Date() })
        .where("id", "=", alice.id)
        .execute();

      const answer = await commitWhenBlocking({
        blocker,
        db,
        work: async () => transfer({ by: alice, to: bob.subject })
      });

      expect(answer).toStrictEqual(failed("forbidden"));
      expect(await owners()).toMatchObject({ [BOARD_ID]: alice.subject, [WORKSPACE_ID]: alice.subject });
    }
  );

  itWithScopes(
    "has no deadlock and no revoked owner when transfers and revocations run at once",
    async ({ database: { db }, prepared: { alice, bob, carol, owners, revoke, root, transfer } }) => {
      // Two keys bound at the instance, so that it can change hands, and two that can never own it.
      await addMembers({ db, members: [root, bob], scopeId: null, scopeKind: "instance" });
      const keys = [root, alice, bob, carol];
      const heirs = [alice, bob, carol, root];
      const targets = [atWorkspace, `board:${BOARD_ID}`, atCarolsBoard, "instance"];
      const heirAt = (step: number) => heirs[step % heirs.length] ?? alice;
      const instanceOwner = async () => {
        const { subject } = await gatewayTables(db)
          .selectFrom("instance_owner")
          .select("subject")
          .executeTakeFirstOrThrow();

        return keys.find((key) => key.subject === subject) ?? root;
      };
      const answers: unknown[] = [];
      const ROUNDS = 8;
      const REVOKE_EVERY = 3;
      const revocationsOf = (by: Key, round: number) =>
        round % REVOKE_EVERY === REVOKE_EVERY - 1 ? [revoke({ by, key: heirAt(round) })] : [];
      // Every target is moved twice in a round, to two heirs.
      const transfersOf = (by: Key, round: number) =>
        [round, round + 1].flatMap((step) =>
          targets.map(async (target, index) => transfer({ by, target, to: heirAt(step + index).subject }))
        );

      for (let round = 0; round < ROUNDS; round += 1) {
        const by = await instanceOwner();
        // A call either answers or the test fails on what Postgres threw, such as a deadlock.
        answers.push(...(await Promise.all([...transfersOf(by, round), ...revocationsOf(by, round)])));
      }

      const scopeOwners = await owners();
      const { subject } = await instanceOwner();
      const owning = unique([...Object.values(scopeOwners), subject]);
      const revoked = await gatewayTables(db)
        .selectFrom("keys")
        .select("id")
        .where("revoked_at", "is not", null)
        .execute();

      expect(answers).toContainEqual(done);
      expect(revoked.filter(({ id }) => owning.includes(`key:${id}`))).toStrictEqual([]);
    }
  );

  itWithScopes(
    "lets the owner of a containing scope and the instance owner transfer a scope that they do not own",
    async ({ prepared: { alice, bob, owners, root, transfer } }) => {
      expect(await transfer({ by: alice, target: atCarolsBoard, to: bob.subject })).toStrictEqual(done);
      expect(await transfer({ by: root, target: atCarolsBoard, to: alice.subject })).toStrictEqual(done);
      expect(await owners()).toMatchObject({ [CAROLS_BOARD_ID]: alice.subject });
    }
  );

  itWithScopes(
    "moves every scope of the old instance owner with the instance",
    async ({ database: { db }, prepared: { alice, bob, owners, root, transfer } }) => {
      await addMembers({ db, members: [bob], scopeId: null, scopeKind: "instance" });

      expect(await transfer({ by: root, target: "instance", to: bob.subject })).toStrictEqual(done);
      expect(await instanceOwnerStore.ownerOf({ db, scopeId: INSTANCE_KIND })).toBe(bob.subject);
      expect(await owners()).toMatchObject({ [OTHER_WORKSPACE_ID]: bob.subject, [WORKSPACE_ID]: alice.subject });
    }
  );

  itWithScopes(
    "lets one of two transfers of the instance win",
    async ({ database: { db }, prepared: { alice, bob, pauses, root, transfer } }) => {
      await addMembers({ db, members: [alice, bob], scopeId: null, scopeKind: "instance" });
      const hold = createHold();
      // Boards move after the instance has its new owner, with nothing committed.
      pauses.transferAll = async (tx) => {
        delete pauses.transferAll;
        await hold.stop(tx);
      };

      const answers = await raceWhileHeld({
        db,
        first: async () => transfer({ by: root, target: "instance", to: alice.subject }),
        hold,
        second: async () => transfer({ by: root, target: "instance", to: bob.subject })
      });

      expect(answers).toStrictEqual({ first: done, second: failed("owner_changed") });
      expect(await instanceOwnerStore.ownerOf({ db, scopeId: INSTANCE_KIND })).toBe(alice.subject);
    }
  );

  itWithScopes(
    "gives the instance away through its store from its owner only, and never within a scope",
    async ({ database: { db }, prepared: { bob, carol, root } }) => {
      const move = async ({ from, within }: { from: Key; within: Nullable<{ id: string; kind: string }> }) =>
        db
          .transaction()
          .execute((tx) => instanceOwnerStore.transferAll({ from: from.subject, to: bob.subject, tx, within }));

      expect(await move({ from: root, within: { id: WORKSPACE_ID, kind: "workspace" } })).toStrictEqual([]);
      expect(await move({ from: carol, within: null })).toStrictEqual([]);
      expect(await move({ from: root, within: null })).toStrictEqual(["instance"]);
      expect(await instanceOwnerStore.ownerOf({ db, scopeId: INSTANCE_KIND })).toBe(bob.subject);
    }
  );

  itWithScopes.for([
    {
      code: "owner_key_expires",
      prepareNewOwner: async ({ db, key }: { db: Kysely<unknown>; key: Key }) => {
        await gatewayTables(db)
          .updateTable("keys")
          .set({ expires_at: new Date("2099-01-01T00:00:00Z") })
          .where("id", "=", key.id)
          .execute();
      },
      what: "has a key that expires"
    },
    {
      code: "owner_not_member",
      prepareNewOwner: async ({ db, key }: { db: Kysely<unknown>; key: Key }) =>
        unbind({ db, key, scopeKind: "board" }),
      what: "holds no role at the target"
    },
    {
      code: "owner_not_member",
      prepareNewOwner: async ({ db, key }: { db: Kysely<unknown>; key: Key }) =>
        unbind({ db, key, scopeKind: "workspace" }),
      what: "holds no role at the membership scope"
    }
  ])(
    "answers $code and moves nothing when the new owner $what",
    async ({ code, prepareNewOwner }, { database: { db }, prepared: { alice, bob, owners, transfer } }) => {
      await prepareNewOwner({ db, key: bob });
      const before = await owners();

      expect(await transfer({ by: alice, target: `board:${BOARD_ID}`, to: bob.subject })).toStrictEqual(failed(code));
      expect(await owners()).toStrictEqual(before);
    }
  );

  itWithScopes.for([
    { code: "owner_inactive", member: true, what: "a member" },
    { code: "owner_not_member", member: false, what: "no member" }
  ])(
    "answers $code for a user who is $what, at a scope and at the instance",
    async ({ code, member }, { database: { db }, prepared: { alice, owners, root, transfer } }) => {
      const user = "user:2";
      const before = await owners();

      if (member) {
        const holders = [{ id: "2", plaintext: "", subject: user }] satisfies Key[];
        await addMembers({ db, members: holders, scopeId: null, scopeKind: "instance" });
        await gatewayTables(db)
          .insertInto("role_bindings")
          .columns(["role_id", "scope_id", "scope_kind", "subject"])
          .expression((eb) =>
            eb
              .selectFrom("role_bindings")
              .select(["role_id", "scope_id", "scope_kind", eb.val(user).as("subject")])
              .where("scope_id", "in", [WORKSPACE_ID, BOARD_ID])
              .where("subject", "=", alice.subject)
          )
          .execute();
      }

      expect(await transfer({ by: alice, target: `board:${BOARD_ID}`, to: user })).toStrictEqual(failed(code));
      expect(await transfer({ by: root, target: "instance", to: user })).toStrictEqual(failed(code));
      expect(await owners()).toStrictEqual(before);
    }
  );

  itWithScopes(
    "counts the owner of the membership scope as its member",
    async ({ database: { db }, prepared: { alice, carol, owners, transfer } }) => {
      await unbind({ db, key: alice, scopeKind: "workspace" });

      expect(await transfer({ by: carol, target: atCarolsBoard, to: alice.subject })).toStrictEqual(done);
      expect(await owners()).toMatchObject({ [CAROLS_BOARD_ID]: alice.subject });
    }
  );

  itWithScopes.for([
    { boundBefore: false, what: "joined" },
    { boundBefore: true, what: "left" }
  ])(
    "answers ownership_busy when the new owner $what the instance while the transfer ran",
    async ({ boundBefore }, { database: { db }, prepared: { alice, bob, owners, pauses, transfer } }) => {
      const join = async () => addMembers({ db, members: [bob], scopeId: null, scopeKind: "instance" });
      const leave = async () => unbind({ db, key: bob, scopeKind: "instance" });

      if (boundBefore) {
        await join();
      }

      const answer = await runWhileBoardTransferIsHeld({
        meanwhile: boundBefore ? leave : join,
        pauses,
        transfer: async () => transfer({ by: alice, target: `board:${BOARD_ID}`, to: bob.subject })
      });

      expect(answer).toStrictEqual(failed("ownership_busy"));
      expect(await owners()).toMatchObject({ [BOARD_ID]: alice.subject });
    }
  );

  itWithScopes(
    "refuses a caller that stopped being the instance owner while its transfer ran",
    async ({ database: { db }, prepared: { alice, bob, carol, owners, pauses, root, transfer } }) => {
      await addMembers({ db, members: [carol], scopeId: null, scopeKind: "instance" });

      const answer = await runWhileBoardTransferIsHeld({
        meanwhile: async () =>
          expect(await transfer({ by: root, target: "instance", to: carol.subject })).toStrictEqual(done),
        pauses,
        transfer: async () => transfer({ by: root, target: `board:${BOARD_ID}`, to: bob.subject })
      });

      expect(answer).toStrictEqual(failed("forbidden"));
      expect(await owners()).toMatchObject({ [BOARD_ID]: alice.subject });
    }
  );

  itWithScopes.for([
    {
      expected: done,
      give: async ({ alice, bob, transfer }: Awaited<ReturnType<typeof prepare>>) =>
        transfer({ by: alice, target: `board:${BOARD_ID}`, to: bob.subject }),
      what: "a transfer to"
    },
    {
      expected: { ok: true },
      give: async ({ bob, carol, createCard }: Awaited<ReturnType<typeof prepare>>) =>
        createCard({ by: carol, owner: bob.subject }),
      what: "the creation of a scope for"
    }
  ])(
    "locks the instance before any owner row in $what a subject bound at it",
    async ({ expected, give }, { database: { db }, prepared }) => {
      await addMembers({ db, members: [prepared.bob], scopeId: null, scopeKind: "instance" });
      const blocker = await db.startTransaction().execute();
      await lockInstance({ tx: blocker });

      const answer = await commitWhenBlocking({
        beforeCommit: async () => scopesOf(db).selectFrom("workspaces").select("id").forUpdate().noWait().execute(),
        blocker,
        db,
        work: async () => give(prepared)
      });

      expect(answer).toStrictEqual(expected);
    }
  );

  // The gate admits the caller, what let it in is handed on, and only then does the action create.
  const createAfter = async ({
    create,
    handOn,
    pauses
  }: {
    create: () => Promise<unknown>;
    handOn: () => Promise<unknown>;
    pauses: Pauses;
  }) => {
    const hold = createHold();
    pauses.admitted = async () => {
      delete pauses.admitted;
      await hold.stopAt(0);
    };
    const created = create();

    try {
      await hold.reached;
      expect(await handOn()).toStrictEqual(done);
    } finally {
      hold.release();
      await Promise.allSettled([created]);
    }

    return created;
  };

  itWithScopes(
    "refuses a scope of its own to a caller that handed on the containing scope after it was admitted",
    async ({ prepared: { alice, bob, createScope, owners, pauses, transfer } }) => {
      const answer = await createAfter({
        create: async () => createScope({ by: alice }),
        handOn: async () => transfer({ by: alice, to: bob.subject }),
        pauses
      });

      expect(answer).toStrictEqual(failed("forbidden"));
      expect(await owners()).not.toHaveProperty(CARD_ID);
    }
  );

  itWithScopes(
    "refuses a scope of its own to a caller that handed on the instance after it was admitted",
    async ({ database: { db }, prepared: { bob, createScope, owners, pauses, root, transfer } }) => {
      await addMembers({ db, members: [bob], scopeId: null, scopeKind: "instance" });

      const answer = await createAfter({
        create: async () => createScope({ by: root, target: "instance" }),
        handOn: async () => transfer({ by: root, target: "instance", to: bob.subject }),
        pauses
      });

      expect(answer).toStrictEqual(failed("forbidden"));
      expect(await owners()).not.toHaveProperty(NEW_WORKSPACE_ID);
    }
  );

  // The instance is not locked for a caller that was not bound to it at first, so it could be handed on again before
  // the commit.
  itWithScopes(
    "does not count the instance for a scope of its own when the caller was given it while it created",
    async ({ database: { db }, prepared: { alice, bob, createScope, owners, pauses, root, transfer } }) => {
      const answer = await createAfter({
        create: async () => {
          // Asked once the first owner has been read, while the owner rows are locked.
          pauses.transfer = async () => {
            delete pauses.transfer;
            await addMembers({ db, members: [alice], scopeId: null, scopeKind: "instance" });
            expect(await transfer({ by: root, target: "instance", to: alice.subject })).toStrictEqual(done);
          };

          return createScope({ by: alice });
        },
        handOn: async () => transfer({ by: alice, to: bob.subject }),
        pauses
      });

      expect(answer).toStrictEqual(failed("forbidden"));
      expect(await owners()).not.toHaveProperty(CARD_ID);
    }
  );

  itWithScopes(
    "lets a caller that a role permits create after it handed on the containing scope",
    async ({ database: { db }, prepared: { alice, bob, createScope, owners, pauses, transfer } }) => {
      const tables = gatewayTables(db);
      const { id } = await tables
        .insertInto("roles")
        .values({ name: "manager", scope_kind: "workspace" })
        .returning("id")
        .executeTakeFirstOrThrow();
      await tables
        .insertInto("role_permissions")
        .values({ permission: accessPermissions.keysManage, role_id: id })
        .execute();
      await tables
        .insertInto("role_bindings")
        .values({ role_id: id, scope_id: WORKSPACE_ID, scope_kind: "workspace", subject: alice.subject })
        .execute();

      const answer = await createAfter({
        create: async () => createScope({ action: "scopes.createAsManager", by: alice }),
        handOn: async () => transfer({ by: alice, to: bob.subject }),
        pauses
      });

      expect(answer).toStrictEqual(done);
      expect(await owners()).toMatchObject({ [CARD_ID]: alice.subject });
    }
  );

  itWithScopes(
    "lets the instance owner create a scope for another",
    async ({ prepared: { bob, createScope, owners, root } }) => {
      expect(await createScope({ by: root, owner: bob.subject, target: "instance" })).toStrictEqual(done);
      expect(await owners()).toMatchObject({ [NEW_WORKSPACE_ID]: bob.subject });
    }
  );

  itWithScopes.for([
    { by: "alice", created: CARD_ID, of: "the workspace", over: atWorkspace, scope: atCarolsBoard },
    { by: "root", created: NEW_WORKSPACE_ID, of: "the instance", over: "instance", scope: "instance" }
  ] as const)(
    "makes a transfer of $of wait for a scope that is being created, and moves it with the rest",
    async ({ by, created, over, scope }, { database: { db }, prepared }) => {
      const { bob, createScope, owners, pauses, transfer } = prepared;
      const caller = prepared[by];
      await addMembers({ db, members: [bob], scopeId: null, scopeKind: "instance" });
      const hold = createHold();
      pauses.created = async (tx) => {
        delete pauses.created;
        await hold.stop(tx);
      };

      const { first, second } = await raceWhileHeld({
        db,
        first: async () => createScope({ by: caller, target: scope }),
        hold,
        second: async () => transfer({ by: caller, target: over, to: bob.subject })
      });

      expect(first).toStrictEqual(done);
      expect(second).toStrictEqual(done);
      expect(await owners()).toMatchObject({ [created]: bob.subject });
    }
  );
});
