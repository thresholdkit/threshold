// Only a server shows which scopes a bulk move reaches, and how a transfer serializes with another transfer, with a
// revocation and with the creation of a scope: what waits for what, what is seen afterwards, and that no mix of them
// deadlocks.
import type { Kysely } from "kysely";

import { arrayAgg } from "@thresholdkit/postgres";
import { type Nullable, unique } from "@thresholdkit/utilities";
import { describe, expect } from "vite-plus/test";

import { accessPermissions } from "../authorization/permissions";
import { gatewayTables } from "../database/gatewayTables";
import { keySubject } from "../identity/expressions/keySubject";
import { createKey } from "../identity/keyFormat";
// Only a server shows which scopes a bulk move reaches, and how a transfer serializes with another transfer, with a
// revocation and with the creation of a scope: what waits for what, what is seen afterwards, and that no mix of them
// deadlocks.
import { instanceOwnerStore } from "../ownership/instanceOwnerStore";
import { lockInstance } from "../ownership/lockInstance";
import { moveScopes } from "../ownership/moveOwnedScopes";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { commitWhenBlocking } from "./blockedSessions.testUtils";
import {
  type prepare,
  WORKSPACE_ID,
  OTHER_WORKSPACE_ID,
  BOARD_ID,
  CAROLS_BOARD_ID,
  OUTSIDE_BOARD_ID,
  atWorkspace,
  atCarolsBoard,
  CARD_ID,
  NEW_WORKSPACE_ID,
  scopesOf,
  type Pauses,
  type Key,
  addMembers,
  failed,
  done,
  createHold,
  defineScopeOwners,
  raceWhileHeld,
  holdAfterKeyLock,
  itWithScopes
} from "./ownershipScenario.testUtils";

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
    async ({
      database: { db },
      server: { db: server },
      prepared: { alice, bob, owners, pauses, revoke, root, transferOn }
    }) => {
      const { held, hold } = holdAfterKeyLock({ db: server, pauses });

      const answers = await raceWhileHeld({
        db,
        first: async () => transferOn(held)({ by: alice, target: `board:${BOARD_ID}`, to: bob.subject }),
        hold,
        second: async () => revoke({ by: root, key: bob })
      });

      expect(answers).toStrictEqual({ first: done, second: failed("owner_key") });
      expect(await owners()).toMatchObject({ [BOARD_ID]: bob.subject });
      expect(
        await gatewayTables(db).selectFrom("keys").select("revoked_at as revokedAt").where("id", "=", bob.id).execute()
      ).toStrictEqual([{ revokedAt: null }]);
    }
  );

  itWithScopes(
    "keeps the key of a subject that owns nothing but a card",
    async ({ prepared: { bob, carol, createCard, revoke, root } }) => {
      expect(await createCard({ by: carol, owner: bob.subject })).toStrictEqual({ ok: true });

      expect(await revoke({ by: root, key: bob })).toStrictEqual(failed("owner_key"));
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
    async ({
      database: { db },
      server: { db: server },
      prepared: { alice, bob, carol, owners, pauses, transfer, transferOn }
    }) => {
      const { held, hold } = holdAfterKeyLock({ db: server, pauses });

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
    async ({
      database: { db },
      server: { db: server },
      prepared: { alice, bob, carol, createCard, owners, pauses, transferOn }
    }) => {
      const { held, hold } = holdAfterKeyLock({ db: server, pauses });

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
      // Revoked before the run, so that the last check has a revoked key to look at.
      const spare = await gatewayTables(db)
        .insertInto("keys")
        .values({ key_hash: createKey().keyHash, name: "spare", revoked_at: new Date() })
        .returning("id")
        .executeTakeFirstOrThrow();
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
      const { revoked } = await gatewayTables(db)
        .selectFrom("keys")
        .select((eb) => arrayAgg(keySubject(eb.ref("id"))).as("revoked"))
        .where("revoked_at", "is not", null)
        .executeTakeFirstOrThrow();

      expect(answers).toContainEqual(done);
      expect(revoked).toContain(`key:${spare.id}`);
      expect(revoked.filter((subject) => owning.includes(subject))).toStrictEqual([]);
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
    async ({ database: { db }, server: { db: server }, prepared: { alice, bob, owners, root, transfer } }) => {
      await addMembers({ db, members: [bob], scopeId: null, scopeKind: "instance" });

      expect(await transfer({ by: root, target: "instance", to: bob.subject })).toStrictEqual(done);
      expect(await instanceOwnerStore.ownerOf({ db: server, scopeId: INSTANCE_KIND })).toBe(bob.subject);
      expect(await owners()).toMatchObject({ [OTHER_WORKSPACE_ID]: bob.subject, [WORKSPACE_ID]: alice.subject });
    }
  );

  itWithScopes(
    "lets one of two transfers of the instance win",
    async ({ database: { db }, server: { db: server }, prepared: { alice, bob, pauses, root, transfer } }) => {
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
      expect(await instanceOwnerStore.ownerOf({ db: server, scopeId: INSTANCE_KIND })).toBe(alice.subject);
    }
  );

  itWithScopes(
    "gives the instance away through its store from its owner only, and never within a scope",
    async ({ database: { db }, server: { db: server }, prepared: { bob, carol, root } }) => {
      const move = async ({ from, within }: { from: Key; within: Nullable<{ id: string; kind: string }> }) =>
        db
          .transaction()
          .execute((tx) =>
            instanceOwnerStore.transferAll({ previousOwners: [from.subject], to: bob.subject, tx, within })
          );

      expect(await move({ from: root, within: { id: WORKSPACE_ID, kind: "workspace" } })).toStrictEqual([]);
      expect(await move({ from: carol, within: null })).toStrictEqual([]);
      expect(await move({ from: root, within: null })).toStrictEqual(["instance"]);
      expect(await instanceOwnerStore.ownerOf({ db: server, scopeId: INSTANCE_KIND })).toBe(bob.subject);
    }
  );

  itWithScopes(
    "moves what any of several owners holds, and only what is within the scope",
    async ({ database: { db }, prepared: { alice, bob, carol, owners, root } }) => {
      const moved = await db.transaction().execute((tx) =>
        moveScopes({
          kinds: ["workspace", "board"],
          owners: defineScopeOwners({}),
          previousOwners: [alice.subject, carol.subject],
          to: bob.subject,
          tx,
          within: { id: WORKSPACE_ID, kind: "workspace" }
        })
      );

      expect(moved).toHaveLength(2);
      expect(moved).toStrictEqual(
        expect.arrayContaining([
          { id: BOARD_ID, kind: "board" },
          { id: CAROLS_BOARD_ID, kind: "board" }
        ])
      );
      expect(await owners()).toStrictEqual({
        [BOARD_ID]: bob.subject,
        [CAROLS_BOARD_ID]: bob.subject,
        [OTHER_WORKSPACE_ID]: root.subject,
        [OUTSIDE_BOARD_ID]: alice.subject,
        [WORKSPACE_ID]: alice.subject
      });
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
