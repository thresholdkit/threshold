// Only a server shows that Postgres accepts this DDL, what the catalog then holds, and that down reverses it.
import { engineTrack } from "@thresholdkit/engine";
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { type Kysely } from "kysely";
import { Migrator, NO_MIGRATIONS } from "kysely/migration";
import { describe, expect, it } from "vite-plus/test";

import type { ComponentDescriptor } from "./componentDescriptor";

import { LEDGER_SCHEMA, ledgerTableNames, readLedgers } from "./ledgers";
import { prepareStorage } from "./prepareStorage";
import { reconcileModes } from "./storageHooks";

const ENGINE_SCHEMA = "engine";
const ID_COLUMN_COUNT = 16;
const MIGRATION_COUNT = 4;
const TABLE_COUNT = 37;
const UUID_TYPE = "uuid";
const UUID_DEFAULT = "gen_random_uuid()";
const BTREE = "btree";
const NULLING_DELETE_ACTIONS = ["n", "d"];
const FOREIGN_KEY = "f";
const ENUM_TYPE = "e";

const migrationOneTables = [
  "dimension_values",
  "dimensions",
  "entities",
  "entitlements_tags",
  "grant_def_enum_values",
  "grant_def_revisions",
  "grant_defs",
  "limit_def_revisions",
  "limit_defs",
  "namespace_revision_dimensions",
  "namespace_revision_values",
  "namespace_revisions",
  "namespaces",
  "plan_def_revisions",
  "plan_defs",
  "catalog_versions"
].toSorted();

const idTables = [
  "dimension_values",
  "dimensions",
  "entities",
  "entitlements_tags",
  "grant_def_enum_values",
  "grant_def_revisions",
  "grant_defs",
  "grant_rules",
  "limit_def_revisions",
  "limit_defs",
  "namespace_revisions",
  "namespaces",
  "plan_def_revisions",
  "plan_defs",
  "pools",
  "revision_entitlements"
];

type CatalogTables = {
  "information_schema.columns": {
    column_default: string | null;
    column_name: string;
    data_type: string;
    table_name: string;
    table_schema: string;
  };
  "pg_catalog.pg_am": { amname: string; oid: number };
  "pg_catalog.pg_attribute": { attisdropped: boolean; attname: string; attnum: number; attrelid: number };
  "pg_catalog.pg_class": { oid: number; relam: number; relname: string; relnamespace: number };
  "pg_catalog.pg_constraint": { confdeltype: string; connamespace: number; contype: string; conname: string };
  "pg_catalog.pg_index": { indexrelid: number; indisvalid: boolean };
  "pg_catalog.pg_namespace": { nspname: string; oid: number };
  "pg_catalog.pg_tables": { schemaname: string; tablename: string };
  "pg_catalog.pg_type": { oid: number; typname: string; typnamespace: number; typtype: string };
};

const descriptors = [engineTrack] satisfies readonly ComponentDescriptor[];

const prepare = ({ db }: { db: Kysely<unknown> }) =>
  prepareStorage({ components: descriptors, db, mode: reconcileModes.apply, scoping: null });

const listTables = async ({ db }: { db: Kysely<unknown> }) => {
  const rows = await db
    .withTables<CatalogTables>()
    .selectFrom("pg_catalog.pg_tables")
    .select("tablename")
    .where("schemaname", "=", ENGINE_SCHEMA)
    .execute();

  return rows.map(({ tablename }) => tablename).toSorted();
};

const engineColumns = ({ db }: { db: Kysely<unknown> }) =>
  db
    .withTables<CatalogTables>()
    .selectFrom("information_schema.columns")
    .select(["column_default", "column_name", "data_type", "table_name"])
    .where("table_schema", "=", ENGINE_SCHEMA);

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
  it("migrates an empty database and then reports current", async () => {
    await withTestDatabase(async ({ db }) => {
      const names = Object.keys(await engineTrack.provider.getMigrations());

      const first = await prepare({ db });
      const second = await prepare({ db });
      const ledgers = await readLedgers({ db });

      expect(first).toStrictEqual(expect.objectContaining({ ok: true, state: "codeAhead" }));
      expect(second).toStrictEqual(expect.objectContaining({ ok: true, state: "current" }));
      expect(ledgers.get(engineTrack.name)).toStrictEqual(names);
      expect(names).toHaveLength(MIGRATION_COUNT);
    });
  });

  it("has no tenant column", async () => {
    await withTestDatabase(async ({ db }) => {
      await prepare({ db });

      const columns = await db
        .withTables<CatalogTables>()
        .selectFrom("pg_catalog.pg_attribute as a")
        .innerJoin("pg_catalog.pg_class as c", "c.oid", "a.attrelid")
        .innerJoin("pg_catalog.pg_namespace as n", "n.oid", "c.relnamespace")
        .select(["a.attname", "c.relname"])
        .where("n.nspname", "=", ENGINE_SCHEMA)
        .where("a.attnum", ">", 0)
        .where("a.attisdropped", "=", false)
        .where("a.attname", "like", "%tenant%")
        .execute();

      expect(columns).toStrictEqual([]);
    });
  });

  it("gives every id column a uuid type and a gen_random_uuid() default", async () => {
    await withTestDatabase(async ({ db }) => {
      await prepare({ db });

      const idColumns = await engineColumns({ db }).where("column_name", "=", "id").execute();
      const wrong = idColumns.filter(
        ({ column_default, data_type }) => data_type !== UUID_TYPE || column_default !== UUID_DEFAULT
      );

      expect(wrong).toStrictEqual([]);
      expect(idColumns).toHaveLength(ID_COLUMN_COUNT);
      expect(idColumns.map(({ table_name }) => table_name).toSorted()).toStrictEqual(idTables);
    });
  });

  it("keeps the ledger in one table", async () => {
    await withTestDatabase(async ({ db }) => {
      await prepare({ db });

      const ledgerColumns = await engineColumns({ db }).where("table_name", "=", "catalog_versions").execute();
      const staleTables = await db
        .withTables<CatalogTables>()
        .selectFrom("pg_catalog.pg_tables")
        .select("tablename")
        .where("schemaname", "=", ENGINE_SCHEMA)
        .where((eb) =>
          eb.or([eb("tablename", "=", "catalog_applied_migrations"), eb("tablename", "like", "%balance%")])
        )
        .execute();
      const staleEnums = await db
        .withTables<CatalogTables>()
        .selectFrom("pg_catalog.pg_type as t")
        .innerJoin("pg_catalog.pg_namespace as n", "n.oid", "t.typnamespace")
        .select("t.typname")
        .where("n.nspname", "=", ENGINE_SCHEMA)
        .where("t.typtype", "=", ENUM_TYPE)
        .where((eb) => eb.or([eb("t.typname", "like", "%direction%"), eb("t.typname", "like", "%spending%")]))
        .execute();

      expect(ledgerColumns.map(({ column_name }) => column_name).toSorted()).toStrictEqual([
        "checksum",
        "migration_name",
        "version"
      ]);
      expect(staleTables).toStrictEqual([]);
      expect(staleEnums).toStrictEqual([]);
    });
  });

  it("has only valid btree indexes and no nulling foreign key", async () => {
    await withTestDatabase(async ({ db }) => {
      await prepare({ db });

      const unusableIndexes = await db
        .withTables<CatalogTables>()
        .selectFrom("pg_catalog.pg_index as i")
        .innerJoin("pg_catalog.pg_class as c", "c.oid", "i.indexrelid")
        .innerJoin("pg_catalog.pg_am as am", "am.oid", "c.relam")
        .innerJoin("pg_catalog.pg_namespace as n", "n.oid", "c.relnamespace")
        .select("c.relname")
        .where("n.nspname", "=", ENGINE_SCHEMA)
        .where((eb) => eb.or([eb("i.indisvalid", "=", false), eb("am.amname", "<>", BTREE)]))
        .execute();
      const nullingKeys = await db
        .withTables<CatalogTables>()
        .selectFrom("pg_catalog.pg_constraint as k")
        .innerJoin("pg_catalog.pg_namespace as n", "n.oid", "k.connamespace")
        .select("k.conname")
        .where("n.nspname", "=", ENGINE_SCHEMA)
        .where("k.contype", "=", FOREIGN_KEY)
        .where("k.confdeltype", "in", NULLING_DELETE_ACTIONS)
        .execute();

      expect(unusableIndexes).toStrictEqual([]);
      expect(nullingKeys).toStrictEqual([]);
    });
  });

  it("down reverses each migration", async () => {
    await withTestDatabase(async ({ db }) => {
      const [firstName] = Object.keys(await engineTrack.provider.getMigrations());
      const migrator = createMigrator({ db });

      const applied = await migrator.migrateToLatest();
      const rolledBackToFirst = await migrator.migrateTo(firstName ?? NO_MIGRATIONS);
      const tablesAfterFirst = await listTables({ db });
      const rolledBackToNone = await migrator.migrateTo(NO_MIGRATIONS);
      const schemas = await db
        .withTables<CatalogTables>()
        .selectFrom("pg_catalog.pg_namespace")
        .select("nspname")
        .where("nspname", "=", ENGINE_SCHEMA)
        .execute();
      const reapplied = await migrator.migrateToLatest();
      const tablesAfterReapply = await listTables({ db });

      expect([applied.error, rolledBackToFirst.error, rolledBackToNone.error, reapplied.error]).toStrictEqual([
        undefined,
        undefined,
        undefined,
        undefined
      ]);
      expect(tablesAfterFirst).toStrictEqual(migrationOneTables);
      expect(schemas).toStrictEqual([]);
      expect(tablesAfterReapply).toHaveLength(TABLE_COUNT);
    });
  });
});
