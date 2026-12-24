// Only a server shows what bootstrapOwner reads and writes, and that calls at the same time make one owner: that the
// later one waits, that a rolled back delivery lets it go on, and that a revocation under way is seen.
import { prepareStorage } from "@thresholdkit/postgres";
import { createItWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { InsertQueryNode, type Kysely, type KyselyPlugin } from "kysely";
import { describe, expect } from "vite-plus/test";

import { GATEWAY_SCHEMA } from "../database/gatewaySchema";
import { gatewayTables } from "../database/gatewayTables";
import { gatewayTrack } from "../database/gatewayTrack";
import { createKey, hashKey, isKey } from "../identity/keyFormat";
import { commitWhenBlocking, sessionIdOf, waitForBlocked } from "./blockedSessions.testUtils";
import { bootstrapOwner } from "./bootstrapOwner";

const LAST_CHARACTERS = 4;
const HASH_BYTES = 32;
const modes = { mint: "mint", seed: "seed" } as const;

type Mode = (typeof modes)[keyof typeof modes];

const itWithGateway = createItWithDatabase(async ({ db }) => {
  expect(await prepareStorage({ components: [gatewayTrack], db, mode: "apply", scoping: null })).toMatchObject({
    ok: true
  });
});

// One call as a process makes it: with the hash of the shared seed key, or with somewhere to deliver a new key.
const bootstrap = async ({
  db,
  delivered,
  mode,
  seedKeyHash
}: {
  db: Kysely<unknown>;
  delivered: string[];
  mode: Mode;
  seedKeyHash: Buffer;
}) =>
  bootstrapOwner({
    db,
    deliver: async (plaintext) => {
      delivered.push(plaintext);
    },
    seedKeyHash: mode === modes.seed ? seedKeyHash : null
  });

const written = async (db: Kysely<unknown>) => {
  const keys = await gatewayTables(db).selectFrom("keys").select(["id", "name"]).execute();
  const owners = await gatewayTables(db).selectFrom("instance_owner").select("subject").execute();

  return { keys, owners };
};

// Stops the handle's call after it has inserted the owner row, with nothing committed, until `release`.
const holdAfterClaim = (db: Kysely<unknown>) => {
  const reached = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const claims = new WeakSet<object>();
  const plugin: KyselyPlugin = {
    transformQuery: ({ node, queryId }) => {
      if (InsertQueryNode.is(node) && node.into?.table.identifier.name === "instance_owner") {
        claims.add(queryId);
      }

      return node;
    },
    transformResult: async ({ queryId, result }) => {
      if (claims.has(queryId)) {
        reached.resolve();
        await released.promise;
      }

      return result;
    }
  };

  return {
    held: db.withPlugin(plugin),
    reached: reached.promise,
    release: () => released.resolve()
  };
};

// Runs `second` while `first` holds the uncommitted owner row, until `second` waits for it in `statement`.
const raceForOwner = async <First, Second>({
  db,
  first,
  second,
  statement
}: {
  db: Kysely<unknown>;
  first: (held: Kysely<unknown>) => Promise<First>;
  second: () => Promise<Second>;
  statement: string;
}) =>
  db.connection().execute(async (connection) => {
    const pid = await sessionIdOf(connection);
    const hold = holdAfterClaim(connection);
    const running: Promise<unknown>[] = [];

    try {
      const firstAnswer = first(hold.held);
      running.push(firstAnswer);
      await hold.reached;
      const secondAnswer = second();
      running.push(secondAnswer);
      await waitForBlocked({ db, pid, statement });
      hold.release();

      return await Promise.allSettled([firstAnswer, secondAnswer]);
    } finally {
      // Also before the database is dropped, when the wait has failed.
      hold.release();
      await Promise.allSettled(running);
    }
  });

const storedKeys = async (db: Kysely<unknown>) =>
  gatewayTables(db)
    .selectFrom("keys")
    .select([
      "expires_at as expiresAt",
      "key_hash as keyHash",
      "last_four as lastFour",
      "name",
      "revoked_at as revokedAt"
    ])
    .execute();

const insertStoredKey = async ({
  db,
  expiresAt,
  keyHash
}: {
  db: Kysely<unknown>;
  expiresAt?: string;
  keyHash: Buffer;
}) => {
  const { id } = await gatewayTables(db)
    .insertInto("keys")
    .values({ expires_at: expiresAt, key_hash: keyHash, name: "ci" })
    .returning("id")
    .executeTakeFirstOrThrow();

  return id;
};

// Where the second call waits: a second seed to insert the same key, the others to insert the owner row.
const ownerInsert = `insert into "${GATEWAY_SCHEMA}"."instance_owner"`;
const keyInsert = `insert into "${GATEWAY_SCHEMA}"."keys"`;

const answered = (outcome: string) => ({ status: "fulfilled", value: { ok: true, outcome } });
const alreadyBootstrapped = (seedKeyIgnored: boolean) => ({
  ok: true,
  outcome: "already_bootstrapped",
  seedKeyIgnored
});
const alreadyAnswered = (seedKeyIgnored: boolean) => ({
  status: "fulfilled",
  value: alreadyBootstrapped(seedKeyIgnored)
});

describe("bootstrapOwner against Postgres", () => {
  itWithGateway.for([
    { first: modes.mint, ignored: false, outcome: "minted", second: modes.mint, statement: ownerInsert },
    { first: modes.mint, ignored: true, outcome: "minted", second: modes.seed, statement: ownerInsert },
    { first: modes.seed, ignored: false, outcome: "seeded", second: modes.mint, statement: ownerInsert },
    { first: modes.seed, ignored: false, outcome: "seeded", second: modes.seed, statement: keyInsert }
  ])(
    "makes one owner when a $second starts while a $first is under way",
    async ({ first, ignored, outcome, second, statement }, { database: { db } }) => {
      const { keyHash: seedKeyHash } = createKey();
      const delivered: string[] = [];

      const answers = await raceForOwner({
        db,
        first: async (held) => bootstrap({ db: held, delivered, mode: first, seedKeyHash }),
        second: async () => bootstrap({ db, delivered, mode: second, seedKeyHash }),
        statement
      });

      expect(answers).toStrictEqual([answered(outcome), alreadyAnswered(ignored)]);
      const { keys, owners } = await written(db);
      expect(keys).toHaveLength(1);
      expect(owners).toStrictEqual([{ subject: `key:${keys[0]?.id}` }]);
      expect(delivered).toHaveLength(first === modes.mint ? 1 : 0);
    }
  );

  itWithGateway(
    "makes the first of two seed keys that start at once the owner, and no key of the other",
    async ({ database: { db } }) => {
      const { keyHash: firstKeyHash } = createKey();
      const { keyHash: secondKeyHash } = createKey();

      const answers = await raceForOwner({
        db,
        first: async (held) => bootstrapOwner({ db: held, deliver: null, seedKeyHash: firstKeyHash }),
        second: async () => bootstrapOwner({ db, deliver: null, seedKeyHash: secondKeyHash }),
        statement: ownerInsert
      });

      expect(answers).toStrictEqual([answered("seeded"), alreadyAnswered(true)]);
      const { keys, owners } = await written(db);
      expect(keys).toHaveLength(1);
      expect(owners).toStrictEqual([{ subject: `key:${keys[0]?.id}` }]);
      expect(await storedKeys(db)).toStrictEqual([
        { expiresAt: null, keyHash: firstKeyHash, lastFour: null, name: "seed", revokedAt: null }
      ]);
    }
  );

  itWithGateway("leaves nothing of a failed delivery, and the call that waited mints", async ({ database: { db } }) => {
    const { keyHash: seedKeyHash } = createKey();
    const delivered: string[] = [];
    const failure = new Error("The disk is full.");

    const answers = await raceForOwner({
      db,
      first: async (held) =>
        bootstrapOwner({ db: held, deliver: async () => Promise.reject(failure), seedKeyHash: null }),
      second: async () => bootstrap({ db, delivered, mode: modes.mint, seedKeyHash }),
      statement: ownerInsert
    });

    expect(answers).toStrictEqual([{ reason: failure, status: "rejected" }, answered("minted")]);
    const { keys, owners } = await written(db);
    expect(keys).toStrictEqual([{ id: expect.any(String), name: "root" }]);
    expect(owners).toStrictEqual([{ subject: `key:${keys[0]?.id}` }]);
    expect(delivered).toHaveLength(1);
  });

  itWithGateway(
    "delivers a new key once, before the commit, and stores only its digest and last characters",
    async ({ database: { db } }) => {
      const delivered: string[] = [];
      const ownersAtDelivery: unknown[] = [];

      const result = await bootstrapOwner({
        db,
        deliver: async (plaintext) => {
          delivered.push(plaintext);
          // Read on another connection, which sees committed rows only.
          const { owners } = await written(db);
          ownersAtDelivery.push(owners);
        },
        seedKeyHash: null
      });

      expect(result).toStrictEqual({ ok: true, outcome: "minted" });
      expect(ownersAtDelivery).toStrictEqual([[]]);
      expect(delivered).toHaveLength(1);
      const [plaintext = ""] = delivered;
      expect(isKey(plaintext)).toBe(true);
      expect(await storedKeys(db)).toStrictEqual([
        {
          expiresAt: null,
          keyHash: hashKey(plaintext),
          lastFour: plaintext.slice(-LAST_CHARACTERS),
          name: "root",
          revokedAt: null
        }
      ]);
    }
  );

  itWithGateway(
    "writes nothing without a way to make an owner, or with a seed hash that is no SHA-256 digest",
    async ({ database: { db } }) => {
      expect(await bootstrapOwner({ db, deliver: null, seedKeyHash: null })).toStrictEqual({
        code: "root_key_output_missing",
        ok: false
      });
      // A hex digest passed as text bytes is the likely mistake: twice the length. The error does not show it.
      const wrong = Buffer.from("ab".repeat(HASH_BYTES));

      await expect(bootstrapOwner({ db, deliver: null, seedKeyHash: wrong })).rejects.toThrow(
        /^The seed key hash must be 32 bytes, a SHA-256 digest\.$/
      );
      expect(await written(db)).toStrictEqual({ keys: [], owners: [] });
    }
  );

  itWithGateway("writes nothing on an instance that has an owner", async ({ database: { db } }) => {
    const { keyHash: seedKeyHash } = createKey();
    const delivered: string[] = [];
    await bootstrap({ db, delivered, mode: modes.mint, seedKeyHash });
    const before = await written(db);

    const answers = [
      await bootstrap({ db, delivered, mode: modes.mint, seedKeyHash }),
      await bootstrap({ db, delivered, mode: modes.seed, seedKeyHash }),
      await bootstrapOwner({ db, deliver: null, seedKeyHash: null })
    ];

    expect(answers.map((answer) => answer.ok && answer.outcome)).toStrictEqual(
      Array.from(answers, () => "already_bootstrapped")
    );
    expect(await written(db)).toStrictEqual(before);
    expect(delivered).toHaveLength(1);
  });

  itWithGateway("makes the key of the seed hash the owner, and delivers nothing", async ({ database: { db } }) => {
    const { keyHash: seedKeyHash } = createKey();
    const delivered: string[] = [];

    expect(await bootstrap({ db, delivered, mode: modes.seed, seedKeyHash })).toStrictEqual({
      ok: true,
      outcome: "seeded"
    });
    expect(delivered).toStrictEqual([]);
    expect(await storedKeys(db)).toStrictEqual([
      { expiresAt: null, keyHash: seedKeyHash, lastFour: null, name: "seed", revokedAt: null }
    ]);
  });

  itWithGateway("makes a key that is there already the owner, and no other", async ({ database: { db } }) => {
    await insertStoredKey({ db, keyHash: createKey().keyHash });
    const { keyHash } = createKey();
    const id = await insertStoredKey({ db, keyHash });

    const result = await bootstrapOwner({ db, deliver: null, seedKeyHash: keyHash });

    expect(result).toStrictEqual({ ok: true, outcome: "seeded" });
    const { keys, owners } = await written(db);
    expect(keys).toHaveLength(2);
    expect(owners).toStrictEqual([{ subject: `key:${id}` }]);
  });

  itWithGateway.for([
    { expiresAt: "2000-01-01T00:00:00Z", what: "has expired" },
    { expiresAt: "2999-01-01T00:00:00Z", what: "will expire" }
  ])("refuses a seed key that $what", async ({ expiresAt }, { database: { db } }) => {
    const { keyHash } = createKey();
    await insertStoredKey({ db, expiresAt, keyHash });

    expect(await bootstrapOwner({ db, deliver: null, seedKeyHash: keyHash })).toStrictEqual({
      code: "seed_key_inactive",
      ok: false
    });
    const { owners } = await written(db);
    expect(owners).toStrictEqual([]);
  });

  itWithGateway("rolls back and rethrows when the delivery fails", async ({ database: { db } }) => {
    const failure = new Error("The disk is full.");

    await expect(bootstrapOwner({ db, deliver: async () => Promise.reject(failure), seedKeyHash: null })).rejects.toBe(
      failure
    );
    expect(await written(db)).toStrictEqual({ keys: [], owners: [] });
  });

  itWithGateway(
    "does not ignore a seed key that owns the instance, also once it is revoked or expired",
    async ({ database: { db } }) => {
      const { keyHash } = createKey();
      const delivered: string[] = [];
      await bootstrap({ db, delivered, mode: modes.seed, seedKeyHash: keyHash });

      expect(await bootstrap({ db, delivered, mode: modes.seed, seedKeyHash: keyHash })).toStrictEqual(
        alreadyBootstrapped(false)
      );

      await gatewayTables(db)
        .updateTable("keys")
        .set({ revoked_at: new Date() })
        .where("key_hash", "=", keyHash)
        .execute();
      expect(await bootstrap({ db, delivered, mode: modes.seed, seedKeyHash: keyHash })).toStrictEqual(
        alreadyBootstrapped(false)
      );

      await gatewayTables(db)
        .updateTable("keys")
        .set({ expires_at: "2000-01-01T00:00:00Z" })
        .where("key_hash", "=", keyHash)
        .execute();
      expect(await bootstrap({ db, delivered, mode: modes.seed, seedKeyHash: keyHash })).toStrictEqual(
        alreadyBootstrapped(false)
      );
    }
  );

  itWithGateway("ignores a stored seed key when another key owns the instance", async ({ database: { db } }) => {
    const { keyHash: ownerKeyHash } = createKey();
    const { keyHash } = createKey();
    const delivered: string[] = [];
    await bootstrap({ db, delivered, mode: modes.seed, seedKeyHash: ownerKeyHash });
    await insertStoredKey({ db, keyHash });
    const before = await written(db);

    expect(await bootstrap({ db, delivered, mode: modes.seed, seedKeyHash: keyHash })).toStrictEqual(
      alreadyBootstrapped(true)
    );
    expect(await written(db)).toStrictEqual(before);
  });

  itWithGateway("ignores an unknown seed key, and stores no key for it", async ({ database: { db } }) => {
    const delivered: string[] = [];
    await bootstrap({ db, delivered, mode: modes.mint, seedKeyHash: createKey().keyHash });
    const before = await written(db);

    expect(await bootstrap({ db, delivered, mode: modes.seed, seedKeyHash: createKey().keyHash })).toStrictEqual(
      alreadyBootstrapped(true)
    );
    expect(await written(db)).toStrictEqual(before);
  });

  itWithGateway("does not ignore a call without a seed key", async ({ database: { db } }) => {
    const delivered: string[] = [];
    await bootstrap({ db, delivered, mode: modes.mint, seedKeyHash: createKey().keyHash });

    expect(await bootstrap({ db, delivered, mode: modes.mint, seedKeyHash: createKey().keyHash })).toStrictEqual(
      alreadyBootstrapped(false)
    );
  });

  itWithGateway("refuses a seed key that is revoked while it waits", async ({ database: { db } }) => {
    const { keyHash } = createKey();
    await insertStoredKey({ db, keyHash });
    const blocker = await db.startTransaction().execute();
    await gatewayTables(blocker)
      .updateTable("keys")
      .set({ revoked_at: new Date() })
      .where("key_hash", "=", keyHash)
      .execute();

    const answer = await commitWhenBlocking({
      blocker,
      db,
      // The insert of the same hash already waits for the update of its row.
      statement: keyInsert,
      work: async () => bootstrapOwner({ db, deliver: null, seedKeyHash: keyHash })
    });

    expect(answer).toStrictEqual({ code: "seed_key_inactive", ok: false });
    const { owners } = await written(db);
    expect(owners).toStrictEqual([]);
  });
});
