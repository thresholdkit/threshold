// Only a server shows what recoverOwner reads, moves and revokes, and what the real actions of leaked keys meet while it
// runs: what waits for it, what it waits for, and what is left afterwards.
import type { Kysely } from "kysely";

import { arrayAgg } from "@thresholdkit/postgres";
import { nook, ok } from "@thresholdkit/utilities";
import { assert, describe, expect, vi } from "vite-plus/test";

import { defineModule } from "../composition/defineModule";
import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { findCaller } from "../identity/callerReader";
import { array } from "../identity/expressions/array";
import { keySubject } from "../identity/expressions/keySubject";
import { createKey, hashKey, isKey } from "../identity/keyFormat";
import { createKeySubject, isKeySubject, keyIdFrom, type Subject, subjectSchema } from "../identity/subject";
import { accessActions } from "../testing/accessActions.testUtils";
import { sessionIdOf } from "./blockedSessions.testUtils";
import { bootstrapOwner } from "./bootstrapOwner";
import { keyRevoked } from "./keyScenario.testUtils";
import {
  BOARD_ID,
  CARD_ID,
  CAROLS_BOARD_ID,
  NEW_WORKSPACE_ID,
  OTHER_WORKSPACE_ID,
  OUTSIDE_BOARD_ID,
  type Pauses,
  SCOPE_KINDS,
  WORKSPACE_ID,
  addMembers,
  atCarolsBoard,
  createHold,
  defineScopeOwners,
  done,
  failed,
  itWithScopes,
  prepare,
  raceWhileHeld,
  scopesOf
} from "./ownershipScenario.testUtils";
import { recoverOwner } from "./recoverOwner";

const EXPIRED = "2000-01-01T00:00:00Z";
const LAST_CHARACTERS = 4;
// Long enough for a recovery to read the key while it is live.
const SHORT_LIFE_MS = 2000;
// One more than the count of parameters a statement can have.
const MANY_KEYS = 65_536;

type Scenario = Awaited<ReturnType<typeof prepare>>;

const compositionWith = (pauses: Pauses) => {
  const owners = defineScopeOwners(pauses);

  return {
    modules: [defineModule({ name: "pages", owners, scopeKinds: SCOPE_KINDS })],
    structure: { scopeKinds: SCOPE_KINDS }
  };
};

// `count` live keys bound at the instance, without a plaintext.
const insertInstanceKeys = async ({ count, db }: { count: number; db: Kysely<unknown> }) => {
  const tables = gatewayTables(db);
  const { subjects } = await tables
    .with("added", (qb) =>
      qb
        .insertInto("keys")
        .columns(["key_hash", "name"])
        .expression((eb) =>
          eb
            .selectFrom(eb.fn<{ n: number }>("generate_series", [eb.lit(1), eb.lit(count)]).as("n"))
            .select((series) => [
              series.fn<Buffer>("sha256", [series.fn("int4send", ["n.n"])]).as("key_hash"),
              series.val("bulk").as("name")
            ])
        )
        .returning("id")
    )
    .selectFrom("added")
    .select((eb) => arrayAgg(keySubject(eb.ref("id"))).as("subjects"))
    .executeTakeFirstOrThrow();
  const roleId = await adminRoleId(db);
  await tables
    .insertInto("role_bindings")
    .columns(["role_id", "scope_kind", "subject"])
    .expression((eb) =>
      eb
        .selectFrom("keys")
        .select((key) => [
          key.val(roleId).as("role_id"),
          key.val("instance").as("scope_kind"),
          keySubject(key.ref("id")).as("subject")
        ])
        .where("name", "=", "bulk")
    )
    .execute();

  return subjects;
};

// The stores of a composition, with their bulk calls counted.
const countedOwners = () => {
  const owners = defineScopeOwners({});
  const spies = Object.values(owners).flatMap((store) => [vi.spyOn(store, "ownedBy"), vi.spyOn(store, "transferAll")]);

  return {
    calls: () => spies.map(({ mock }) => mock.calls.length),
    composition: {
      modules: [defineModule({ name: "pages", owners, scopeKinds: SCOPE_KINDS })],
      structure: { scopeKinds: SCOPE_KINDS }
    }
  };
};

const recover = async ({
  db,
  pauses = {},
  revokeOthers
}: {
  db: Kysely<unknown>;
  pauses?: Pauses;
  revokeOthers: boolean;
}) => {
  const delivered: string[] = [];
  const result = await recoverOwner({
    composition: compositionWith(pauses),
    db,
    deliver: async (plaintext) => {
      delivered.push(plaintext);

      return ok();
    },
    revokeOthers
  });

  return { delivered, result };
};

const instanceOwner = async (db: Kysely<unknown>) => {
  const { subject } = await gatewayTables(db).selectFrom("instance_owner").select("subject").executeTakeFirstOrThrow();

  return subjectSchema.parse(subject);
};

const revokedIds = async (db: Kysely<unknown>) => {
  const { ids } = await gatewayTables(db)
    .selectNoFrom((eb) =>
      array(eb.selectFrom("keys").select("id").where("revoked_at", "is not", null).orderBy("id")).as("ids")
    )
    .executeTakeFirstOrThrow();

  return ids;
};

const keyCount = async (db: Kysely<unknown>) => {
  const { count } = await gatewayTables(db)
    .selectFrom("keys")
    .select((eb) => eb.cast<number>(eb.fn.countAll(), "integer").as("count"))
    .executeTakeFirstOrThrow();

  return count;
};

const adminRoleId = async (db: Kysely<unknown>) => {
  const { id } = await gatewayTables(db)
    .selectFrom("roles")
    .select("id")
    .where("name", "=", "admin")
    .where("scope_kind", "=", "instance")
    .executeTakeFirstOrThrow();

  return id;
};

// The scenario with alice as an admin of the instance: the key that has leaked.
const prepareLeak = async ({ db, server }: { db: Kysely<unknown>; server: Kysely<unknown> }) => {
  const scenario = await prepare({ db, server });
  const roleId = await adminRoleId(db);
  await gatewayTables(db)
    .insertInto("role_bindings")
    .values({ role_id: roleId, scope_kind: "instance", subject: scenario.alice.subject })
    .execute();

  return { ...scenario, roleId };
};

const itWithLeak = createItWithServer(({ database, server }) => prepareLeak({ db: database.db, server: server.db }));

// Everything as `prepare` left it, with `owner` on the instance.
const untouched = ({ alice, carol, root }: Scenario) => ({
  [BOARD_ID]: alice.subject,
  [CAROLS_BOARD_ID]: carol.subject,
  [OTHER_WORKSPACE_ID]: root.subject,
  [OUTSIDE_BOARD_ID]: alice.subject,
  [WORKSPACE_ID]: alice.subject
});

const moved = [
  { kind: "instance" },
  { id: OTHER_WORKSPACE_ID, kind: "workspace" },
  { id: WORKSPACE_ID, kind: "workspace" },
  { id: BOARD_ID, kind: "board" },
  { id: OUTSIDE_BOARD_ID, kind: "board" }
];

const byScope = (first: { id?: string; kind: string }, second: { id?: string; kind: string }) =>
  `${first.kind}:${first.id}`.localeCompare(`${second.kind}:${second.id}`);

describe("recoverOwner against Postgres", () => {
  itWithLeak(
    "with revokeOthers, leaves the new key as the only one at the instance, and keeps the keys bound below it",
    async ({ database: { db }, prepared: scenario }) => {
      const { alice, bob, carol, owners, root, transfer } = scenario;
      // Bound at the instance but expired: it cannot act, so it is left as it is.
      const { keyHash } = createKey();
      const { id: expiredId } = await gatewayTables(db)
        .insertInto("keys")
        .values({ expires_at: EXPIRED, key_hash: keyHash, name: "old" })
        .returning("id")
        .executeTakeFirstOrThrow();
      await addMembers({
        db,
        members: [{ id: expiredId, plaintext: "", subject: createKeySubject(expiredId) }],
        scopeId: null,
        scopeKind: "instance"
      });
      const before = await keyCount(db);

      const { delivered, result } = await recover({ db, revokeOthers: true });

      const owner = await instanceOwner(db);
      expect(result).toMatchObject({ ok: true });
      assert(result.ok);
      expect(result.revoked.toSorted()).toStrictEqual([root.id, alice.id].toSorted());
      expect(result.transferred.toSorted(byScope)).toStrictEqual(moved.toSorted(byScope));
      expect(await owners()).toStrictEqual({
        [BOARD_ID]: owner,
        [CAROLS_BOARD_ID]: carol.subject,
        [OTHER_WORKSPACE_ID]: owner,
        [OUTSIDE_BOARD_ID]: owner,
        [WORKSPACE_ID]: owner
      });
      expect(await revokedIds(db)).toStrictEqual([root.id, alice.id].toSorted());
      expect(await keyCount(db)).toBe(before + 1);
      // The delivered key is the owner's, and it works.
      const [plaintext = ""] = delivered;
      expect(delivered).toHaveLength(1);
      expect(isKey(plaintext)).toBe(true);
      assert(isKeySubject(owner));
      const stored = await gatewayTables(db)
        .selectFrom("keys")
        .select(["expires_at as expiresAt", "key_hash as keyHash", "last_four as lastFour"])
        .where("id", "=", keyIdFrom(owner))
        .execute();
      expect(stored).toStrictEqual([
        { expiresAt: null, keyHash: hashKey(plaintext), lastFour: plaintext.slice(-LAST_CHARACTERS) }
      ]);
      const recovered = { id: keyIdFrom(owner), plaintext, subject: owner };
      expect(await transfer({ by: recovered, to: bob.subject })).toStrictEqual(done);
    }
  );

  itWithScopes("reports a card that it moved", async ({ database: { db }, prepared: { owners, root } }) => {
    await scopesOf(db)
      .insertInto("cards")
      .values({ board_id: BOARD_ID, id: CARD_ID, owner: root.subject, workspace_id: WORKSPACE_ID })
      .execute();

    const { result } = await recover({ db, revokeOthers: false });

    expect(result).toMatchObject({ transferred: expect.arrayContaining([{ id: CARD_ID, kind: "card" }]) });
    expect(await owners()).toMatchObject({ [CARD_ID]: await instanceOwner(db) });
  });

  itWithLeak(
    "without revokeOthers, moves only what the old owner held and revokes nothing",
    async ({ database: { db }, prepared: scenario }) => {
      const { result } = await recover({ db, revokeOthers: false });

      const owner = await instanceOwner(db);
      expect(result).toStrictEqual({
        ok: true,
        revoked: [],
        transferred: [{ kind: "instance" }, { id: OTHER_WORKSPACE_ID, kind: "workspace" }]
      });
      expect(await scenario.owners()).toStrictEqual({ ...untouched(scenario), [OTHER_WORKSPACE_ID]: owner });
      expect(await revokedIds(db)).toStrictEqual([]);
    }
  );

  itWithScopes(
    "asks each store as often for more owners than a statement has parameters as for one, and moves what they held",
    async ({ database: { db }, prepared: { alice, carol, owners } }) => {
      const run = async (revokeOthers: boolean) => {
        const { calls, composition } = countedOwners();
        const result = await recoverOwner({ composition, db, deliver: async () => ok(), revokeOthers });

        return { calls: calls(), result };
      };
      const one = await run(false);
      const bulk = await insertInstanceKeys({ count: MANY_KEYS, db });
      const [first = "user:none"] = bulk;
      const last = bulk.at(-1) ?? "user:none";
      await scopesOf(db).insertInto("workspaces").values({ id: NEW_WORKSPACE_ID, owner: first }).execute();
      await scopesOf(db).updateTable("boards").set({ owner: last }).where("id", "=", OUTSIDE_BOARD_ID).execute();

      const many = await run(true);

      const owner = await instanceOwner(db);
      expect(many.calls).toStrictEqual(one.calls);
      expect(many.result).toMatchObject({ ok: true });
      assert(many.result.ok);
      expect(many.result.revoked).toHaveLength(MANY_KEYS + 1);
      expect(many.result.transferred.toSorted(byScope)).toStrictEqual(
        [
          { kind: "instance" },
          { id: OTHER_WORKSPACE_ID, kind: "workspace" },
          { id: NEW_WORKSPACE_ID, kind: "workspace" },
          { id: OUTSIDE_BOARD_ID, kind: "board" }
        ].toSorted(byScope)
      );
      expect(await owners()).toStrictEqual({
        [BOARD_ID]: alice.subject,
        [CAROLS_BOARD_ID]: carol.subject,
        [NEW_WORKSPACE_ID]: owner,
        [OTHER_WORKSPACE_ID]: owner,
        [OUTSIDE_BOARD_ID]: owner,
        [WORKSPACE_ID]: alice.subject
      });
    }
  );

  itWithScopes.for(["user", "revoked", "missing"] as const)(
    "takes over from an owner that is %s",
    async (unusable, { database: { db }, prepared: { alice, owners, root } }) => {
      const keys = gatewayTables(db);
      let previous: Subject = root.subject;

      if (unusable === "user") {
        previous = "user:gone";
        await keys.updateTable("instance_owner").set({ subject: previous }).execute();
        await scopesOf(db)
          .updateTable("workspaces")
          .set({ owner: previous })
          .where("id", "=", OTHER_WORKSPACE_ID)
          .execute();
      } else if (unusable === "revoked") {
        await keys.updateTable("keys").set({ revoked_at: new Date() }).where("id", "=", root.id).execute();
      } else {
        await keys.deleteFrom("keys").where("id", "=", root.id).execute();
      }

      const { delivered, result } = await recover({ db, revokeOthers: true });

      const owner = await instanceOwner(db);
      expect(result).toMatchObject({ ok: true, revoked: [] });
      expect(delivered).toHaveLength(1);
      expect(owner).not.toBe(previous);
      expect(await owners()).toMatchObject({ [OTHER_WORKSPACE_ID]: owner, [WORKSPACE_ID]: alice.subject });
    }
  );

  itWithLeak(
    "leaves everything as it was when the delivery fails, and returns its failure",
    async ({ database: { db }, prepared: scenario }) => {
      const before = await keyCount(db);

      const result = await recoverOwner({
        composition: compositionWith({}),
        db,
        deliver: async () => nook({ code: "disk_full" }),
        revokeOthers: true
      });

      expect(result).toStrictEqual({
        code: "root_key_not_delivered",
        failure: { code: "disk_full", ok: false },
        ok: false
      });
      expect(await scenario.owners()).toStrictEqual(untouched(scenario));
      expect(await instanceOwner(db)).toBe(scenario.root.subject);
      expect(await revokedIds(db)).toStrictEqual([]);
      expect(await keyCount(db)).toBe(before);
    }
  );

  itWithLeak(
    "leaves everything as it was when the delivery throws",
    async ({ database: { db }, prepared: scenario }) => {
      const failure = new Error("The disk is full.");
      const before = await keyCount(db);

      await expect(
        recoverOwner({
          composition: compositionWith({}),
          db,
          deliver: async () => Promise.reject(failure),
          revokeOthers: true
        })
      ).rejects.toBe(failure);

      expect(await scenario.owners()).toStrictEqual(untouched(scenario));
      expect(await instanceOwner(db)).toBe(scenario.root.subject);
      expect(await revokedIds(db)).toStrictEqual([]);
      expect(await keyCount(db)).toBe(before);
    }
  );

  itWithScopes(
    "answers not_bootstrapped without an instance owner, and writes and delivers nothing",
    async ({ database: { db } }) => {
      await gatewayTables(db).deleteFrom("instance_owner").execute();
      const before = await keyCount(db);

      const { delivered, result } = await recover({ db, revokeOthers: true });

      expect(result).toStrictEqual({ code: "not_bootstrapped", ok: false });
      expect(delivered).toStrictEqual([]);
      expect(await keyCount(db)).toBe(before);
    }
  );

  // The old owner keeps its key and its bindings, and only its ownership is gone.
  itWithScopes(
    "refuses a scope of its own to an old owner whose create was admitted before the recovery",
    async ({ database: { db }, prepared: { createScope, owners, pauses, root } }) => {
      const hold = createHold();
      pauses.admitted = async () => {
        delete pauses.admitted;
        await hold.stopAt(0);
      };
      const created = createScope({ by: root, target: "instance" });

      try {
        await hold.reached;
        const { result } = await recover({ db, revokeOthers: false });
        expect(result).toMatchObject({ ok: true });
      } finally {
        hold.release();
        await Promise.allSettled([created]);
      }

      expect(await created).toStrictEqual(failed("forbidden"));
      expect(await owners()).not.toHaveProperty(NEW_WORKSPACE_ID);
    }
  );

  itWithLeak("can be run again straight away", async ({ database: { db }, prepared: { alice, owners, root } }) => {
    await recover({ db, revokeOthers: true });
    const first = await instanceOwner(db);

    const { result } = await recover({ db, revokeOthers: true });

    const second = await instanceOwner(db);
    expect(result).toMatchObject({ ok: true, revoked: [first.slice("key:".length)] });
    expect(await owners()).toMatchObject({ [OTHER_WORKSPACE_ID]: second, [WORKSPACE_ID]: second });
    expect(await revokedIds(db)).toStrictEqual([root.id, alice.id, first.slice("key:".length)].toSorted());
  });

  itWithLeak(
    "goes through when a key bound at the instance expires while it runs",
    async ({ database: { db }, prepared: scenario }) => {
      const tables = gatewayTables(db);
      const hasExpired = async (id: string) => {
        const expired = await tables
          .selectFrom("keys")
          .select("id")
          .where("id", "=", id)
          .where("expires_at", "<", (eb) => eb.fn<Date>("clock_timestamp", []))
          .executeTakeFirst();

        return expired !== undefined;
      };
      const { keyHash } = createKey();
      const { id } = await tables
        .insertInto("keys")
        .values({ expires_at: new Date(Date.now() + SHORT_LIFE_MS).toISOString(), key_hash: keyHash, name: "brief" })
        .returning("id")
        .executeTakeFirstOrThrow();
      await addMembers({
        db,
        members: [{ id, plaintext: "", subject: createKeySubject(id) }],
        scopeId: null,
        scopeKind: "instance"
      });
      // Boards move after the live keys have been read and before they are locked.
      const pauses: Pauses = {
        transferAll: async () => {
          delete pauses.transferAll;
          await expect.poll(async () => hasExpired(id), { timeout: SHORT_LIFE_MS + SHORT_LIFE_MS }).toBe(true);
        }
      };

      const { delivered, result } = await recover({ db, pauses, revokeOthers: true });

      expect(result).toMatchObject({ ok: true });
      expect(delivered).toHaveLength(1);
      expect(await revokedIds(db)).toContain(scenario.alice.id);
    }
  );

  // Each of these gets past the locks in a way that no action can, from inside the recovery's own transaction.
  itWithLeak.for(["a scope given back to the old owner", "a key bound at the instance"] as const)(
    "rolls back and delivers nothing when the last look finds %s",
    async (found, { database: { db }, prepared: scenario }) => {
      const roleId = await adminRoleId(db);
      const bindKey = async (tx: Kysely<unknown>) => {
        await gatewayTables(tx)
          .insertInto("role_bindings")
          .values({ role_id: roleId, scope_kind: "instance", subject: scenario.bob.subject })
          .execute();
      };
      const giveBack = async (tx: Kysely<unknown>) => {
        await scopesOf(tx)
          .updateTable("workspaces")
          .set({ owner: scenario.root.subject })
          .where("id", "=", OTHER_WORKSPACE_ID)
          .execute();
      };
      const pauses: Pauses = {
        // Boards move after workspaces, and after the keys bound at the instance have been read.
        transferAll: async (tx) => {
          delete pauses.transferAll;

          await (found === "a key bound at the instance" ? bindKey(tx) : giveBack(tx));
        }
      };

      const { delivered, result } = await recover({ db, pauses, revokeOthers: true });

      expect(result).toStrictEqual({ code: "ownership_busy", ok: false });
      expect(delivered).toStrictEqual([]);
      expect(await scenario.owners()).toStrictEqual(untouched(scenario));
      expect(await revokedIds(db)).toStrictEqual([]);
    }
  );

  // Recovery is held at the delivery, with everything written and nothing committed.
  itWithLeak.for(["grant", "create", "transfer"] as const)(
    "makes a %s wait, and then refuses what involves a revoked key",
    async (action, { database: { db }, prepared: scenario }) => {
      const { alice, bob, carol, owners, roleId } = scenario;
      // A workspace that the recovery leaves alone, so that carol's transfer meets only the question of the new owner.
      await scopesOf(db)
        .updateTable("workspaces")
        .set({ owner: carol.subject })
        .where("id", "=", WORKSPACE_ID)
        .execute();
      const calls = {
        create: {
          code: "forbidden",
          run: async () =>
            scenario.act({
              action: accessActions.keys.create.name,
              by: alice,
              input: { name: "x", roleId },
              target: "instance"
            })
        },
        grant: {
          code: "forbidden",
          run: async () =>
            scenario.act({
              action: accessActions.bindings.grant.name,
              by: alice,
              input: { roleId, subject: bob.subject },
              target: "instance"
            })
        },
        // Carol's key stays. The new owner she names is one that the recovery is revoking.
        transfer: {
          code: "owner_inactive",
          run: async () => scenario.transfer({ by: carol, target: atCarolsBoard, to: alice.subject })
        }
      };
      const hold = createHold();
      const before = await keyCount(db);

      await db.connection().execute(async (connection) => {
        // Asked before the recovery: afterwards the connection is busy with its transaction.
        const session = await sessionIdOf(connection);
        const answers = await raceWhileHeld({
          db,
          first: async () =>
            recoverOwner({
              composition: compositionWith({}),
              db: connection,
              deliver: async () => {
                await hold.stopAt(session);

                return ok();
              },
              revokeOthers: true
            }),
          hold,
          second: calls[action].run
        });

        expect(answers).toMatchObject({ first: { ok: true } });
        expect(answers.second).toStrictEqual(failed(calls[action].code));
      });

      expect(await owners()).toMatchObject({ [CAROLS_BOARD_ID]: carol.subject });
      expect(await keyCount(db)).toBe(before + 1);
    }
  );

  itWithLeak(
    "waits for a transfer of the instance that is under way, and takes over from the owner it names",
    async ({ database: { db }, prepared: { alice, pauses, root, transfer } }) => {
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
        second: async () => recover({ db, revokeOthers: false })
      });

      expect(answers).toMatchObject({ second: { result: { ok: true } } });
      expect(answers.first).toStrictEqual(done);
    }
  );

  itWithLeak(
    "waits for a transfer to a key bound at the instance, and moves what it gave",
    async ({ database: { db }, prepared: { alice, carol, owners, pauses, transfer } }) => {
      const hold = createHold();
      // The board moves after the instance has been locked for a new owner that is bound at it.
      pauses.transfer = async (tx) => {
        delete pauses.transfer;
        await hold.stop(tx);
      };
      const { first } = await raceWhileHeld({
        db,
        first: async () => transfer({ by: carol, target: atCarolsBoard, to: alice.subject }),
        hold,
        second: async () => recover({ db, revokeOthers: true })
      });

      expect(first).toStrictEqual(done);
      expect(await owners()).toMatchObject({ [CAROLS_BOARD_ID]: await instanceOwner(db) });
    }
  );

  itWithLeak(
    "waits for a revocation that is under way, and leaves that key out",
    async ({ database: { db }, prepared: { bob, pauses, revoke, root } }) => {
      await addMembers({ db, members: [bob], scopeId: null, scopeKind: "instance" });
      const hold = createHold();
      pauses.ownedBy = async (tx) => {
        delete pauses.ownedBy;
        await hold.stop(tx);
      };
      const { first, second } = await raceWhileHeld({
        db,
        first: async () => revoke({ by: root, key: bob }),
        hold,
        second: async () => recover({ db, revokeOthers: true })
      });

      expect(first).toStrictEqual(keyRevoked);
      expect(second.result).toMatchObject({ ok: true });
      assert(second.result.ok);
      expect(second.result.revoked).not.toContain(bob.id);
    }
  );

  itWithScopes("leaves one working owner key when two recoveries run at once", async ({ database: { db } }) => {
    const hold = createHold();
    const firstKeys: string[] = [];

    await db.connection().execute(async (connection) => {
      const session = await sessionIdOf(connection);
      const { first, second } = await raceWhileHeld({
        db,
        first: async () =>
          recoverOwner({
            composition: compositionWith({}),
            db: connection,
            deliver: async (plaintext) => {
              firstKeys.push(plaintext);
              await hold.stopAt(session);

              return ok();
            },
            revokeOthers: true
          }),
        hold,
        second: async () => recover({ db, revokeOthers: true })
      });

      expect([first.ok, second.result.ok]).toStrictEqual([true, true]);
      const [replaced = ""] = firstKeys;
      const [kept = ""] = second.delivered;
      expect(await findCaller({ db, key: replaced })).toBeNull();
      expect(await findCaller({ db, key: kept })).toMatchObject({ ownsInstance: true });
    });
  });

  itWithScopes(
    "does not give the instance back to its seed key at the restart after a recovery",
    async ({ database: { db }, prepared: { root } }) => {
      await recover({ db, revokeOthers: true });

      const restarted = await bootstrapOwner({ db, deliver: null, seedKeyHash: hashKey(root.plaintext) });

      expect(restarted).toStrictEqual({ ok: true, outcome: "already_bootstrapped", seedKeyIgnored: true });
      expect(await findCaller({ db, key: root.plaintext })).toBeNull();
    }
  );

  itWithLeak("holds against leaked keys that keep writing", async ({ database: { db }, prepared: scenario }) => {
    const { alice, bob, carol, owners, roleId, root } = scenario;
    await addMembers({ db, members: [root, bob], scopeId: null, scopeKind: "instance" });
    const state = { recovered: false };
    const leaked = [root, alice, bob];
    // Each worker repeats one write of a leaked key until the recovery is through, and then once more.
    const writes = [
      ...leaked.map(
        (by) => async () =>
          scenario.act({ action: accessActions.keys.create.name, by, input: { name: "x", roleId }, target: "instance" })
      ),
      ...leaked.map(
        (by) => async () =>
          scenario.act({
            action: accessActions.bindings.grant.name,
            by,
            input: { roleId, subject: carol.subject },
            target: "instance"
          })
      ),
      ...leaked.map((to) => async () => scenario.transfer({ by: root, target: atCarolsBoard, to: to.subject })),
      async () => scenario.revoke({ by: alice, key: bob })
    ];
    const answered: unknown[] = [];
    const work = async (write: () => Promise<unknown>) => {
      while (!state.recovered) {
        answered.push(await write());
      }

      answered.push(await write());
    };
    const workers = writes.map(work);

    try {
      await expect.poll(() => answered.length).toBeGreaterThan(writes.length);
      const { result } = await recover({ db, revokeOthers: true });
      expect(result).toMatchObject({ ok: true });
    } finally {
      state.recovered = true;
      await Promise.all(workers);
    }

    const owner = await instanceOwner(db);
    const tables = gatewayTables(db);
    const { bound } = await tables
      .selectFrom("role_bindings")
      .select((eb) => arrayAgg(eb.ref("subject")).as("bound"))
      .where("scope_kind", "=", "instance")
      .executeTakeFirstOrThrow();
    const { revoked } = await tables
      .selectFrom("keys")
      .select((eb) => arrayAgg(keySubject(eb.ref("id"))).as("revoked"))
      .where("revoked_at", "is not", null)
      .executeTakeFirstOrThrow();
    const owning = Object.values(await owners());

    // Every key that is still bound at the instance is revoked, and nothing revoked owns anything.
    const revokedSubjects: ReadonlyArray<string> = revoked;
    expect(bound).not.toStrictEqual([]);
    expect(bound.filter((subject) => !revokedSubjects.includes(subject))).toStrictEqual([]);
    expect([owner, ...owning].filter((subject) => revokedSubjects.includes(subject))).toStrictEqual([]);
  });
});
