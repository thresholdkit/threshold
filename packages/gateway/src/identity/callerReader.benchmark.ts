// How long the read that every request makes takes, with the server's login and row security, at a small and a large
// number of keys. The two should be close: the lookup must not grow with the number of keys.
import { createPool, prepareStorage } from "@thresholdkit/postgres";
import { type TestDatabase, withServerLogin, withTestDatabase } from "@thresholdkit/postgres-testkit";
import { Kysely, PostgresDialect, sql } from "kysely";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { GATEWAY_SCHEMA } from "../database/gatewaySchema";
import { gatewayTables } from "../database/gatewayTables";
import { gatewayTrack } from "../database/gatewayTrack";
import { findCaller } from "./callerReader";
import { createKey } from "./keyFormat";

const FEW_KEYS = 100;
const MANY_KEYS = 100_000;
// One statement takes at most 65,535 parameters.
const INSERT_BATCH = 5000;
// Relative to the repository root. The folder is ignored by git: timings belong to the machine that measured them.
const FEW_SAVED = ".vitest/benchmarks/findCallerFewKeys.json";
const MANY_SAVED = ".vitest/benchmarks/findCallerManyKeys.json";

// Every key has one binding, so the bindings grow with the keys. Returns the last key, the one that calls.
const seedKeys = async ({ count, db }: { count: number; db: Kysely<unknown> }) => {
  const tables = gatewayTables(db);
  const role = await tables
    .selectFrom("roles")
    .select("id")
    .where("name", "=", "admin")
    .where("scope_kind", "=", "instance")
    .executeTakeFirstOrThrow();
  let caller = "";

  for (let seeded = 0; seeded < count; seeded += INSERT_BATCH) {
    const keys = Array.from({ length: Math.min(INSERT_BATCH, count - seeded) }, createKey);
    const inserted = await tables
      .insertInto("keys")
      .values(keys.map(({ keyHash }) => ({ expires_at: null, key_hash: keyHash, name: "ci", revoked_at: null })))
      .returning("id")
      .execute();

    await tables
      .insertInto("role_bindings")
      .values(
        inserted.map(({ id }) => ({ role_id: role.id, scope_id: null, scope_kind: "instance", subject: `key:${id}` }))
      )
      .execute();
    caller = keys.at(-1)?.plaintext ?? caller;
  }

  // A server's tables have statistics. Without them the planner guesses.
  await sql`analyze`.execute(db);

  return caller;
};

// A pool as a server makes it, so the lookup is a prepared statement.
const createServerDb = ({ connection: { database, host, password, port, user } }: TestDatabase) => {
  const pool = createPool({
    connection: { database, host, port, ssl: false, user },
    limits: { connectionTimeoutMillis: 5000, idleTimeoutMillis: 10_000, max: 1, maxLifetimeSeconds: 900 },
    password: async () => password
  });
  pool.on("error", () => undefined);

  return new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });
};

type Lookup = { db: Kysely<unknown>; key: string };

const lookupAmong =
  (count: number) =>
  // Vitest reads a fixture's dependencies from this pattern, so it stays even when empty.
  // oxlint-disable-next-line no-empty-pattern
  async ({}, use: (lookup: Lookup) => Promise<void>) =>
    withTestDatabase(async (database) => {
      expect(
        await prepareStorage({ components: [gatewayTrack], db: database.db, mode: "apply", scoping: null })
      ).toMatchObject({ ok: true });
      const key = await seedKeys({ count, db: database.db });

      await withServerLogin({
        database,
        schemas: [GATEWAY_SCHEMA],
        work: async (server) => {
          const db = createServerDb(server);

          try {
            // A lookup that finds nothing would be fast and measure the wrong thing.
            const caller = await findCaller({ db, key });
            expect(caller?.boundRoles).toHaveLength(1);
            await use({ db, key });
          } finally {
            await db.destroy();
          }
        }
      });
    });

const itWithKeys = it.extend<{ few: Lookup; many: Lookup }>({
  few: lookupAmong(FEW_KEYS),
  many: lookupAmong(MANY_KEYS)
});

describe("findCaller", () => {
  itWithKeys("looks up the caller of a request", async ({ bench, few, many }) => {
    const save = process.env.SAVE_BENCHMARK === "true";
    const saved = [
      { name: `${FEW_KEYS} keys, saved`, path: FEW_SAVED },
      { name: `${MANY_KEYS} keys, saved`, path: MANY_SAVED }
    ].flatMap(({ name, path }) => (!save && existsSync(path) ? [bench.from(name, path)] : []));

    await bench.compare(
      bench(`${FEW_KEYS} keys`, { writeResult: save ? FEW_SAVED : undefined }, async () => {
        await findCaller(few);
      }),
      bench(`${MANY_KEYS} keys`, { writeResult: save ? MANY_SAVED : undefined }, async () => {
        await findCaller(many);
      }),
      ...saved
    );
  });
});
