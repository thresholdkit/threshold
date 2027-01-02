// Only a server shows that Postgres accepts this DDL, that each migration can be undone, and that a refused one
// changes nothing.
import { ENGINE_SCHEMA, engineTrack } from "@thresholdkit/engine";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { Kysely, PostgresDialect } from "kysely";
import { Migrator, NO_MIGRATIONS } from "kysely/migration";
import { Pool } from "pg";
import { describe, expect } from "vite-plus/test";

import type { ComponentDescriptor } from "./componentDescriptor";

import { reconcileModes } from "../tenants/storageHooks";
import { whenDisconnected } from "../testing/whenDisconnected.testUtils";
import { engineOf } from "./engineRules.testUtils";
import { LEDGER_SCHEMA, ledgerTableNames, readLedgers } from "./ledgers";
import { prepareStorage } from "./prepareStorage";

const MIGRATION_COUNT = 5;

type CatalogTables = {
  "pg_catalog.pg_attribute": {
    attisdropped: boolean;
    attname: string;
    attnotnull: boolean;
    atttypid: number;
    atttypmod: number;
    attnum: number;
    attrelid: number;
  };
  "pg_catalog.pg_class": { oid: number; relam: number; relkind: string; relname: string; relnamespace: number };
  "pg_catalog.pg_constraint": {
    confdeltype: string;
    conname: string;
    connamespace: number;
    conrelid: number;
    contype: string;
    oid: number;
  };
  "pg_catalog.pg_enum": { enumlabel: string; enumsortorder: number; enumtypid: number };
  "pg_catalog.pg_indexes": { indexdef: string; indexname: string; schemaname: string; tablename: string };
  "pg_catalog.pg_namespace": { nspname: string; oid: number };
  "pg_catalog.pg_type": { oid: number; typname: string; typnamespace: number; typtype: string };
};

const NOT_NULL_VIOLATION = "23502";
const LOCK_TIMEOUT_MS = 1000;
// The notice PostgreSQL sends when it cuts an identifier to 63 bytes.
const NAME_TOO_LONG = "42622";
const RELATION_KIND_TABLE = "r";

const descriptors = [engineTrack] satisfies ReadonlyArray<ComponentDescriptor>;

const prepare = ({ db }: { db: Kysely<unknown> }) =>
  prepareStorage({ components: descriptors, db, mode: reconcileModes.apply, scoping: null });

type MigrationTarget = Parameters<Migrator["migrateTo"]>[0];

const migrationError = async ({ migrator, name }: { migrator: Migrator; name: MigrationTarget }) => {
  const result = await migrator.migrateTo(name);

  return result.error;
};

const LATEST_INDEX = -1;
const PREVIOUS_INDEX = -2;

const latestMigrationName = async () =>
  Object.keys(await engineTrack.provider.getMigrations()).at(LATEST_INDEX) ?? NO_MIGRATIONS;

const previousMigrationName = async () =>
  Object.keys(await engineTrack.provider.getMigrations()).at(PREVIOUS_INDEX) ?? NO_MIGRATIONS;

// Catalog rows that a round trip must reproduce exactly.
const catalogSnapshot = async ({ db }: { db: Kysely<unknown> }) => {
  const catalog = db.withTables<CatalogTables>();
  const columns = await catalog
    .selectFrom("pg_catalog.pg_attribute as a")
    .innerJoin("pg_catalog.pg_class as c", "c.oid", "a.attrelid")
    .innerJoin("pg_catalog.pg_namespace as n", "n.oid", "c.relnamespace")
    .select(["c.relname as tableName", "a.attname as columnName", "a.attnotnull as notNull"])
    .select((eb) => eb.fn<string>("format_type", ["a.atttypid", "a.atttypmod"]).as("columnType"))
    .where("n.nspname", "=", ENGINE_SCHEMA)
    .where("c.relkind", "=", RELATION_KIND_TABLE)
    .where("a.attnum", ">", 0)
    .where("a.attisdropped", "=", false)
    .orderBy("c.relname")
    .orderBy("a.attname")
    .execute();
  const constraints = await catalog
    .selectFrom("pg_catalog.pg_constraint as k")
    .innerJoin("pg_catalog.pg_class as c", "c.oid", "k.conrelid")
    .innerJoin("pg_catalog.pg_namespace as n", "n.oid", "k.connamespace")
    .select(["c.relname as tableName", "k.conname as constraintName", "k.contype as kind"])
    .select(["k.confdeltype as deleteAction"])
    .select((eb) => eb.fn<string>("pg_get_constraintdef", ["k.oid"]).as("definition"))
    .where("n.nspname", "=", ENGINE_SCHEMA)
    .orderBy("c.relname")
    .orderBy("k.conname")
    .execute();
  const indexes = await catalog
    .selectFrom("pg_catalog.pg_indexes")
    .select(["indexname as indexName", "indexdef as definition"])
    .where("schemaname", "=", ENGINE_SCHEMA)
    .orderBy("indexname")
    .execute();
  const enumValues = await catalog
    .selectFrom("pg_catalog.pg_enum as e")
    .innerJoin("pg_catalog.pg_type as t", "t.oid", "e.enumtypid")
    .innerJoin("pg_catalog.pg_namespace as n", "n.oid", "t.typnamespace")
    .select(["t.typname as typeName", "e.enumlabel as label"])
    .where("n.nspname", "=", ENGINE_SCHEMA)
    .orderBy("t.typname")
    .orderBy("e.enumsortorder")
    .execute();

  return { columns, constraints, enumValues, indexes };
};

const createMigrator = ({ db }: { db: Kysely<unknown> }) => {
  const { lockTable, table } = ledgerTableNames(engineTrack.name);

  return new Migrator({
    db,
    migrationLockTableName: lockTable,
    migrationTableName: table,
    migrationTableSchema: LEDGER_SCHEMA,
    provider: engineTrack.provider
  });
};

describe("engineTrack against Postgres", () => {
  itWithDatabase("migrates an empty database and then reports current", async ({ database: { db } }) => {
    const names = Object.keys(await engineTrack.provider.getMigrations());

    const first = await prepare({ db });
    const second = await prepare({ db });
    const ledgers = await readLedgers({ db });

    expect(first).toStrictEqual(expect.objectContaining({ ok: true, state: "codeAhead" }));
    expect(second).toStrictEqual(expect.objectContaining({ ok: true, state: "current" }));
    expect(ledgers.get(engineTrack.name)).toStrictEqual(names);
    expect(names).toHaveLength(MIGRATION_COUNT);
  });

  // PostgreSQL cuts a longer name and goes on, so two names can become one.
  itWithDatabase("keeps every identifier within 63 bytes", async ({ database: { connection } }) => {
    const notices: (string | undefined)[] = [];
    const pool = new Pool({ ...connection, ssl: false });
    pool.on("connect", (client) => client.on("notice", ({ code }) => notices.push(code)));
    pool.on("error", () => undefined);
    const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

    try {
      expect(await prepare({ db })).toMatchObject({ ok: true });
      expect(notices).not.toContain(NAME_TOO_LONG);
    } finally {
      await db.destroy();
    }
  });

  itWithDatabase(
    "refuses an up while a grant definition exists, and leaves the catalog unchanged",
    async ({ database: { db } }) => {
      const migrator = createMigrator({ db });
      expect(await migrationError({ migrator, name: await previousMigrationName() })).toBeUndefined();
      await engineOf({ db }).insertInto("grant_defs").values({ key: "grant", type: "boolean" }).execute();
      const before = await catalogSnapshot({ db });

      const error = await migrationError({ migrator, name: await latestMigrationName() });

      expect(error).toMatchObject({ code: NOT_NULL_VIOLATION, column: "type", table: "grant_defs" });
      expect(await catalogSnapshot({ db })).toStrictEqual(before);
    }
  );

  itWithDatabase(
    "refuses a down while a grant definition exists, and leaves the catalog unchanged",
    async ({ database: { db } }) => {
      const migrator = createMigrator({ db });
      expect(await migrationError({ migrator, name: await latestMigrationName() })).toBeUndefined();
      await engineOf({ db }).insertInto("grant_defs").values({ key: "grant", type: "boolean" }).execute();
      const before = await catalogSnapshot({ db });

      const error = await migrationError({ migrator, name: await previousMigrationName() });

      expect(error).toMatchObject({ code: NOT_NULL_VIOLATION, column: "type", table: "grant_defs" });
      expect(await catalogSnapshot({ db })).toStrictEqual(before);
    }
  );

  itWithDatabase("refuses a down without waiting on the grant tables", async ({ database: { connection, db } }) => {
    const migrator = createMigrator({ db });
    expect(await migrationError({ migrator, name: await latestMigrationName() })).toBeUndefined();
    await engineOf({ db }).insertInto("grant_defs").values({ key: "grant", type: "boolean" }).execute();
    const timedPool = new Pool({ ...connection, max: 2, options: `-c lock_timeout=${LOCK_TIMEOUT_MS}` });
    const timedDb = new Kysely<unknown>({ dialect: new PostgresDialect({ pool: timedPool }) });

    try {
      // The open transaction holds ACCESS SHARE on a grant table until it ends. Only the migration runs under the lock timeout.
      await db.transaction().execute(async (transaction) => {
        await engineOf({ db: transaction })
          .selectFrom("grant_rule_enum_selections")
          .select("grant_rule_id as grantRuleId")
          .execute();

        const error = await migrationError({
          migrator: createMigrator({ db: timedDb }),
          name: await previousMigrationName()
        });

        expect(error).toMatchObject({ code: NOT_NULL_VIOLATION, column: "type", table: "grant_defs" });
      });
    } finally {
      const disconnected = whenDisconnected(timedPool);
      await timedDb.destroy();
      await disconnected;
    }
  });

  itWithDatabase("each migration can be undone and applied again without a trace", async ({ database: { db } }) => {
    const names = Object.keys(await engineTrack.provider.getMigrations());
    const migrator = createMigrator({ db });
    const empty = await catalogSnapshot({ db });
    let previous: MigrationTarget = NO_MIGRATIONS;

    for (const name of names) {
      const before = await catalogSnapshot({ db });
      expect(await migrationError({ migrator, name })).toBeUndefined();
      const after = await catalogSnapshot({ db });
      expect(await migrationError({ migrator, name: previous })).toBeUndefined();
      expect(await catalogSnapshot({ db })).toStrictEqual(before);
      expect(await migrationError({ migrator, name })).toBeUndefined();
      expect(await catalogSnapshot({ db })).toStrictEqual(after);
      previous = name;
    }

    expect(await migrationError({ migrator, name: NO_MIGRATIONS })).toBeUndefined();
    expect(await catalogSnapshot({ db })).toStrictEqual(empty);
    const schemas = await db
      .withTables<CatalogTables>()
      .selectFrom("pg_catalog.pg_namespace")
      .select("nspname")
      .where("nspname", "=", ENGINE_SCHEMA)
      .execute();
    expect(schemas).toStrictEqual([]);
  });
});
