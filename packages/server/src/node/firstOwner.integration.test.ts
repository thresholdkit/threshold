// The first owner that a start creates on PostgreSQL: once, however many servers start, and not at all when it is
// refused.
import { ownerPolicies } from "@thresholdkit/boot";
import { GATEWAY_SCHEMA } from "@thresholdkit/gateway";
import {
  countLockWaiters,
  createSeedKey,
  dropCommitTrigger,
  holdCommits,
  holdTable,
  refuseCommits,
  type TestDatabase
} from "@thresholdkit/postgres-testkit";
import { settingNames } from "@thresholdkit/settings";
import { nook } from "@thresholdkit/utilities";
import { type Kysely } from "kysely";
import { chmod, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assert, describe, expect, vi } from "vite-plus/test";

import { itWithStart, resetExitCodeAfterEach, variablesOf, withBootCheck } from "./startServer.testUtils";

const MODE_BITS = 0o777;
const OWNER_ONLY = 0o600;
const READ_ONLY = 0o500;
const COMMIT_LOCK = 4711;
const STARTS_AT_ONCE = 5;
const KEY_PREFIX = "th_sk_";
const SOME_HASH = createSeedKey().hash;
const statuses = { ok: 200 } as const;
// Every server waits out its grace period when the test stops it.
const TWO_STOPS_MS = 60_000;
const IGNORED = `Warning: SEED_KEY_HASH: seed_key_ignored`;
const ROOT_USER = 0;

type GatewayTables = {
  instance_owner: { subject: string };
  keys: { expires_at: string | null; key_hash: Buffer; name: string; revoked_at: string | null };
};

const gatewayOf = (db: Kysely<unknown>) => db.withTables<GatewayTables>().withSchema(GATEWAY_SCHEMA);

// How many owners, keys and files there are.
const madeBy = async ({ db, directory }: { db: TestDatabase["db"]; directory: string }) => {
  const owners = await gatewayOf(db).selectFrom("instance_owner").select("subject").execute();
  const keys = await gatewayOf(db).selectFrom("keys").select("name").execute();

  return { files: await readdir(directory), keys: keys.length, owners: owners.length };
};

const nothing = { files: [], keys: 0, owners: 0 };

const answerTo = async ({ key, port }: { key: string; port: number }) => {
  const answer = await fetch(`http://127.0.0.1:${port}/threshold/v1/roles`, {
    headers: { Authorization: `Bearer ${key}` }
  });

  return answer.status;
};

// Starts what `begin` starts while no key can be stored, and lets them go on once every one of them waits for that. So
// all of them have found no owner before any creates one.
const togetherAtKeyInsert = async <Result>({
  begin,
  db
}: {
  begin: () => readonly Promise<Result>[];
  db: TestDatabase["db"];
}) => {
  const holder = await holdTable({ db, schema: GATEWAY_SCHEMA, table: "keys" });
  let pending: readonly Promise<Result>[] = [];

  try {
    pending = begin();
    await vi.waitFor(
      async () => {
        expect(await countLockWaiters({ db, lockType: "relation" })).toBe(pending.length);
      },
      { timeout: 20_000 }
    );
  } finally {
    await holder.rollback().execute();
    // Also when the wait above failed, so that every server is there to be stopped.
    await Promise.allSettled(pending);
  }

  return Promise.all(pending);
};

resetExitCodeAfterEach();

describe("the first start of an instance", () => {
  itWithStart("writes a key of the owner to the file", async ({ database, keyFile, serverLogin, start }) => {
    const variables = variablesOf({ maintenance: database.connection, server: serverLogin });

    const { server } = await start({ variables });

    assert(server);
    expect(await answerTo({ key: await readFile(keyFile, "utf8"), port: server.port })).toBe(statuses.ok);
  });

  itWithStart(
    "creates one owner with one key, in one file that only its user reads",
    async ({ database, directory, keyFile, start }) => {
      await start({ variables: variablesOf({ server: database.connection }) });

      const { mode } = await stat(keyFile);
      expect(mode & MODE_BITS).toBe(OWNER_ONLY);
      expect(await madeBy({ db: database.db, directory })).toStrictEqual({ files: ["root.key"], keys: 1, owners: 1 });
    }
  );

  itWithStart("prints where the key is, and not the key", async ({ database, keyFile, start }) => {
    const { output } = await start({ variables: variablesOf({ server: database.connection }) });

    expect(output()).toContain(`Its key is in ${keyFile}`);
    expect(output()).not.toContain(await readFile(keyFile, "utf8"));
  });

  itWithStart(
    "makes the seed key the owner, writes no file and prints neither the key nor its hash",
    async ({ database, directory, serverLogin, start }) => {
      const seed = createSeedKey();
      const variables = variablesOf({ maintenance: database.connection, server: serverLogin });

      const { output, server } = await start({ variables: { ...variables, [settingNames.seedKeyHash]: seed.hash } });

      assert(server);
      expect(await answerTo({ key: seed.key, port: server.port })).toBe(statuses.ok);
      expect(await madeBy({ db: database.db, directory })).toStrictEqual({ files: [], keys: 1, owners: 1 });
      expect(output()).not.toContain(seed.key);
      expect(output()).not.toContain(seed.hash);
    }
  );

  itWithStart("reads the hash of the seed key from a file", async ({ database, directory, start }) => {
    const seed = createSeedKey();
    const hashFile = join(directory, "seed.hash");
    await writeFile(hashFile, `${seed.hash}\n`);

    const { server } = await start({
      variables: { ...variablesOf({ server: database.connection }), [settingNames.seedKeyHashFile]: hashFile }
    });

    assert(server);
    expect(await answerTo({ key: seed.key, port: server.port })).toBe(statuses.ok);
  });

  itWithStart(
    "refuses a hash file with another content and does not repeat it",
    async ({ database, directory, start }) => {
      const seed = createSeedKey();
      const hashFile = join(directory, "seed.hash");
      await writeFile(hashFile, seed.key);

      const { output, server } = await start({
        variables: { ...variablesOf({ server: database.connection }), [settingNames.seedKeyHashFile]: hashFile }
      });

      expect(server).toBeUndefined();
      expect(output()).toContain(`SEED_KEY_HASH_FILE: must be the SHA-256 of a key`);
      expect(output()).not.toContain(seed.key);
    }
  );
});

describe("servers that start at once on an empty database", () => {
  itWithStart(
    "create one owner, whose key is in the file that they share",
    async ({ database, directory, keyFile, serverLogin, start }) => {
      const variables = variablesOf({ maintenance: database.connection, server: serverLogin });

      const started = await Promise.all([start({ variables }), start({ variables })]);

      const key = await readFile(keyFile, "utf8");
      for (const { output, server } of started) {
        assert(server, output());
        expect(await answerTo({ key, port: server.port })).toBe(statuses.ok);
        expect(output()).not.toContain(key);
      }
      expect(await madeBy({ db: database.db, directory })).toStrictEqual({ files: ["root.key"], keys: 1, owners: 1 });
    },
    TWO_STOPS_MS
  );

  itWithStart(
    "create one owner from one seed key, and no file",
    async ({ database, directory, serverLogin, start }) => {
      const seed = createSeedKey();
      const variables = {
        ...variablesOf({ maintenance: database.connection, server: serverLogin }),
        [settingNames.seedKeyHash]: seed.hash
      };

      const started = await Promise.all([start({ variables }), start({ variables })]);

      for (const { output, server } of started) {
        assert(server, output());
        expect(await answerTo({ key: seed.key, port: server.port })).toBe(statuses.ok);
        expect(output()).not.toContain(seed.hash);
      }
      expect(await madeBy({ db: database.db, directory })).toStrictEqual({ files: [], keys: 1, owners: 1 });
    },
    TWO_STOPS_MS
  );

  itWithStart(
    "both listen when the second starts while the first has written the key and not yet committed",
    async ({ database, directory, keyFile, serverLogin, start }) => {
      const variables = variablesOf({ maintenance: database.connection, server: serverLogin });
      // Migrates, and leaves the instance without an owner.
      await start({ ownerPolicy: ownerPolicies.setupOnly, variables });
      process.exitCode = undefined;
      // The commit of the owner waits for a lock that the test holds.
      await holdCommits({
        db: database.db,
        lockKey: COMMIT_LOCK,
        name: "wait_for_test",
        schema: GATEWAY_SCHEMA,
        table: "instance_owner"
      });
      const holder = await database.db.startTransaction().execute();
      const pending: ReturnType<typeof start>[] = [];
      let isSecondDone = false;

      try {
        await holder.selectNoFrom((eb) => eb.fn("pg_advisory_xact_lock", [eb.val(COMMIT_LOCK)]).as("locked")).execute();
        pending.push(start({ variables }));
        await vi.waitFor(async () => stat(keyFile), { timeout: 20_000 });
        pending.push(
          start({ variables }).finally(() => {
            isSecondDone = true;
          })
        );
        // Until the second waits for the first, or has given up.
        await vi.waitFor(
          async () => {
            const waiting = await database.db
              .withTables<{ pg_stat_activity: { datname: string; pid: number; wait_event_type: string | null } }>()
              .selectFrom("pg_stat_activity")
              .select("pid")
              .where("datname", "=", (eb) => eb.fn<string>("current_database"))
              .where("wait_event_type", "=", "Lock")
              .execute();
            assert(isSecondDone || waiting.length === 2);
          },
          { timeout: 20_000 }
        );
      } finally {
        await holder.rollback().execute();
        await Promise.allSettled(pending);
      }

      for (const { output, server } of await Promise.all(pending)) {
        expect(server, output()).toBeDefined();
      }
      expect(await madeBy({ db: database.db, directory })).toStrictEqual({ files: ["root.key"], keys: 1, owners: 1 });
    },
    TWO_STOPS_MS
  );
});

describe("more starts than two, and starts that differ", () => {
  itWithStart(
    "five at once create one owner, one key and one file whose key works for each",
    async ({ database, directory, keyFile, serverLogin, start }) => {
      const variables = variablesOf({ maintenance: database.connection, server: serverLogin });
      // Migrates, and leaves the instance without an owner.
      await start({ ownerPolicy: ownerPolicies.setupOnly, variables });

      const started = await togetherAtKeyInsert({
        begin: () => Array.from({ length: STARTS_AT_ONCE }, async () => start({ variables })),
        db: database.db
      });

      const key = await readFile(keyFile, "utf8");
      for (const { output, server } of started) {
        assert(server, output());
        expect(await answerTo({ key, port: server.port })).toBe(statuses.ok);
        expect(output()).not.toContain(key);
      }
      expect(await madeBy({ db: database.db, directory })).toStrictEqual({ files: ["root.key"], keys: 1, owners: 1 });
    },
    TWO_STOPS_MS
  );

  itWithStart(
    "with two seed keys create one owner, and the other start goes on and warns",
    async ({ database, directory, serverLogin, start }) => {
      const variables = variablesOf({ maintenance: database.connection, server: serverLogin });
      const seeds = [createSeedKey(), createSeedKey()];
      await start({ ownerPolicy: ownerPolicies.setupOnly, variables });

      const started = await togetherAtKeyInsert({
        begin: () =>
          seeds.map(async ({ hash }) => start({ variables: { ...variables, [settingNames.seedKeyHash]: hash } })),
        db: database.db
      });

      const output = started.map(({ output: lines }) => lines()).join("\n");
      expect(started.map(({ server }) => server)).not.toContain(undefined);
      expect(output.split(IGNORED)).toHaveLength(2);
      for (const { hash, key } of seeds) {
        expect(output).not.toContain(hash);
        expect(output).not.toContain(key);
      }
      expect(await madeBy({ db: database.db, directory })).toStrictEqual({ files: [], keys: 1, owners: 1 });
    },
    TWO_STOPS_MS
  );
});

describe("a commit that fails after the key was written", () => {
  itWithStart(
    "leaves the file and no owner, which refuses the next start until the file is removed",
    async ({ database, directory, keyFile, start }) => {
      const variables = variablesOf({ server: database.connection });
      await start({ ownerPolicy: ownerPolicies.setupOnly, variables });
      const refusal = { db: database.db, name: "refuse_commit", schema: GATEWAY_SCHEMA, table: "instance_owner" };
      await refuseCommits(refusal);

      const failed = await start({ variables });

      const key = await readFile(keyFile, "utf8");
      expect(failed.server).toBeUndefined();
      expect(failed.output()).not.toContain(key);
      expect(await madeBy({ db: database.db, directory })).toStrictEqual({ files: ["root.key"], keys: 0, owners: 0 });

      await dropCommitTrigger(refusal);
      const blocked = await start({ variables });

      expect(blocked.server).toBeUndefined();
      expect(blocked.output()).toContain("key_file_in_the_way");
      expect(blocked.output()).not.toContain(key);
      expect(await readFile(keyFile, "utf8")).toBe(key);

      await rm(keyFile);
      const done = await start({ variables });

      expect(done.server, done.output()).toBeDefined();
      expect(await madeBy({ db: database.db, directory })).toStrictEqual({ files: ["root.key"], keys: 1, owners: 1 });
    }
  );
});

describe("a start that may not create the first owner", () => {
  itWithStart("leaves nothing when a boot check refuses it", async ({ database, directory, start }) => {
    const app = withBootCheck(async () => nook({ code: "smoke_detected" }));

    const { server } = await start({ app, variables: variablesOf({ server: database.connection }) });

    expect(server).toBeUndefined();
    expect(await madeBy({ db: database.db, directory })).toStrictEqual(nothing);
  });

  itWithStart("prints no key and no hash when a boot check refuses it", async ({ database, start }) => {
    const app = withBootCheck(async () => nook({ code: "smoke_detected" }));
    const seed = createSeedKey();

    const { output } = await start({
      app,
      variables: { ...variablesOf({ server: database.connection }), [settingNames.seedKeyHash]: seed.hash }
    });

    expect(output()).toContain("smoke_detected");
    expect(output()).not.toContain(seed.hash);
    expect(output()).not.toContain(KEY_PREFIX);
  });

  itWithStart.skipIf(process.getuid?.() === ROOT_USER)(
    "leaves nothing when the key cannot be written",
    async ({ database, directory, keyFile, start }) => {
      await chmod(directory, READ_ONLY);

      const { output, server } = await start({ variables: variablesOf({ server: database.connection }) });

      expect(server).toBeUndefined();
      expect(process.exitCode).toBe(1);
      expect(output()).toContain(`ROOT_KEY_PATH: ${keyFile} cannot be written: EACCES: key_not_written`);
      expect(output()).not.toContain(KEY_PREFIX);
      expect(await madeBy({ db: database.db, directory })).toStrictEqual(nothing);
    }
  );

  itWithStart("leaves a file that is in the way of the key", async ({ database, directory, keyFile, start }) => {
    await writeFile(keyFile, "kept");

    const { output, server } = await start({ variables: variablesOf({ server: database.connection }) });

    expect(server).toBeUndefined();
    expect(output()).toContain(`ROOT_KEY_PATH: ${keyFile} is in the way, and the instance has no owner yet`);
    expect(output()).not.toContain(KEY_PREFIX);
    expect(await readFile(keyFile, "utf8")).toBe("kept");
    expect(await madeBy({ db: database.db, directory })).toStrictEqual({ files: ["root.key"], keys: 0, owners: 0 });
  });

  itWithStart("names ROOT_KEY_PATH when there is no path for the key", async ({ database, directory, start }) => {
    const { output, server } = await start({
      variables: { ...variablesOf({ server: database.connection }), [settingNames.rootKeyPath]: "" }
    });

    expect(server).toBeUndefined();
    expect(output()).toContain(`ROOT_KEY_PATH: is required while the instance has no owner`);
    expect(output()).toContain("root_key_output_missing");
    expect(output()).not.toContain(KEY_PREFIX);
    expect(await madeBy({ db: database.db, directory })).toStrictEqual(nothing);
  });

  itWithStart.for([
    { seedHash: "", unprinted: KEY_PREFIX, what: "without a seed key" },
    { seedHash: SOME_HASH, unprinted: SOME_HASH, what: "with a seed key" }
  ])(
    "is refused where only the setup creates the owner, $what",
    async ({ seedHash, unprinted }, { database, directory, start }) => {
      const { output, server } = await start({
        ownerPolicy: ownerPolicies.setupOnly,
        variables: { ...variablesOf({ server: database.connection }), [settingNames.seedKeyHash]: seedHash }
      });

      expect(server).toBeUndefined();
      expect(process.exitCode).toBe(1);
      expect(output()).toContain("not_bootstrapped");
      expect(output()).not.toContain(unprinted);
      expect(await madeBy({ db: database.db, directory })).toStrictEqual(nothing);
    }
  );

  itWithStart.for([
    { expiresAt: null, revokedAt: "2000-01-01T00:00:00Z", what: "revoked" },
    { expiresAt: "2999-01-01T00:00:00Z", revokedAt: null, what: "going to expire" }
  ])("is refused a seed key that is $what", async ({ expiresAt, revokedAt }, { database, directory, start }) => {
    const seed = createSeedKey();
    const variables = variablesOf({ server: database.connection });
    await start({ ownerPolicy: ownerPolicies.setupOnly, variables });
    await gatewayOf(database.db)
      .insertInto("keys")
      .values({
        expires_at: expiresAt,
        key_hash: Buffer.from(seed.hash, "hex"),
        name: "old",
        revoked_at: revokedAt
      })
      .execute();

    const { output, server } = await start({
      variables: { ...variables, [settingNames.seedKeyHash]: seed.hash }
    });

    expect(server).toBeUndefined();
    expect(output()).toContain(`SEED_KEY_HASH: the key is revoked or has an expiry`);
    expect(output()).toContain("seed_key_inactive");
    expect(output()).not.toContain(seed.hash);
    expect(await madeBy({ db: database.db, directory })).toStrictEqual({ files: [], keys: 1, owners: 0 });
  });

  itWithStart(
    "names the maintenance URL with only a login that does not own the tables",
    async ({ database, directory, serverLogin, start }) => {
      await start({
        ownerPolicy: ownerPolicies.setupOnly,
        variables: variablesOf({ maintenance: database.connection, server: serverLogin })
      });

      const { output, server } = await start({ variables: variablesOf({ server: serverLogin }) });

      expect(server).toBeUndefined();
      expect(output()).toContain(`DATABASE_MAINTENANCE_URL: the instance has no owner yet`);
      expect(output()).toContain("login_not_owner");
      expect(output()).not.toContain(KEY_PREFIX);
      expect(await madeBy({ db: database.db, directory })).toStrictEqual(nothing);
    }
  );
});

describe("a start of an instance that has an owner", () => {
  itWithStart.for([
    { isLimited: false, login: "the login that owns the tables" },
    { isLimited: true, login: "a login that does not own them" }
  ])(
    "goes on with $login, and warns about a seed key that is not the owner's",
    { timeout: TWO_STOPS_MS },
    async ({ isLimited }, { database, directory, serverLogin, start }) => {
      await start({ variables: variablesOf({ maintenance: database.connection, server: serverLogin }) });
      const seed = createSeedKey();

      const { output, server } = await start({
        variables: {
          ...variablesOf({ server: isLimited ? serverLogin : database.connection }),
          [settingNames.seedKeyHash]: seed.hash
        }
      });

      expect(server, output()).toBeDefined();
      expect(output()).toContain(IGNORED);
      expect(output()).not.toContain(seed.hash);
      expect(await madeBy({ db: database.db, directory })).toStrictEqual({ files: ["root.key"], keys: 1, owners: 1 });
    }
  );

  itWithStart(
    "says nothing about the seed key that is the owner's",
    async ({ database, start }) => {
      const seed = createSeedKey();
      const variables = {
        ...variablesOf({ server: database.connection }),
        [settingNames.seedKeyHash]: seed.hash
      };
      await start({ variables });

      const { output, server } = await start({ variables });

      expect(server, output()).toBeDefined();
      expect(output()).not.toContain(IGNORED);
    },
    TWO_STOPS_MS
  );

  itWithStart(
    "goes on with the key file still there, and leaves it as it is",
    async ({ database, keyFile, start }) => {
      const variables = variablesOf({ server: database.connection });
      await start({ variables });
      const key = await readFile(keyFile, "utf8");
      const { mtimeMs } = await stat(keyFile);

      const { output, server } = await start({ variables });

      expect(server, output()).toBeDefined();
      expect(await readFile(keyFile, "utf8")).toBe(key);
      expect(await stat(keyFile)).toMatchObject({ mtimeMs });
      expect(output()).not.toContain(key);
    },
    TWO_STOPS_MS
  );

  itWithStart(
    "takes the hash of the owner's seed key in upper case as the same key",
    async ({ database, start }) => {
      const seed = createSeedKey();
      const variables = variablesOf({ server: database.connection });
      await start({ variables: { ...variables, [settingNames.seedKeyHash]: seed.hash } });

      const { output, server } = await start({
        variables: { ...variables, [settingNames.seedKeyHash]: seed.hash.toUpperCase() }
      });

      assert(server, output());
      expect(output()).not.toContain(IGNORED);
      expect(await answerTo({ key: seed.key, port: server.port })).toBe(statuses.ok);
    },
    TWO_STOPS_MS
  );

  itWithStart(
    "goes on where only the setup creates the owner",
    async ({ database, start }) => {
      const variables = variablesOf({ server: database.connection });
      await start({ variables });

      const { output, server } = await start({ ownerPolicy: ownerPolicies.setupOnly, variables });

      expect(server, output()).toBeDefined();
    },
    TWO_STOPS_MS
  );
});
