// Only a server shows that Postgres accepts this DDL, what the catalog then holds, that down reverses it, and how a check evaluates NULL: a check that yields NULL accepts the row, and only Postgres runs that three-valued logic.
import { type EngineDB, engineTrack } from "@thresholdkit/engine";
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { type Insertable, type Kysely } from "kysely";
import { Migrator, NO_MIGRATIONS } from "kysely/migration";
import { DatabaseError } from "pg";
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

const GRANT_NUMBER_FIELDS_CHECK = "grant_def_revisions_number_fields_check";
const LIMIT_LAYER_MINUTES_CHECK = "limit_individual_layers_custom_minutes_check";
const POOL_LAYER_MINUTES_CHECK = "pool_layers_custom_minutes_check";
const CUSTOM_MINUTES = 30;
const ABOVE_MAXIMUM_MINUTES = 565_921;

type Engine = Kysely<EngineDB>;
type GrantRevisionValues = Omit<Insertable<EngineDB["grant_def_revisions"]>, "grant_def_id" | "revision">;
type LayerValues = Pick<Insertable<EngineDB["pool_layers"]>, "custom_minutes" | "period" | "window_kind">;

const grantAccepted = [
  {},
  { number_integer_max: 5, number_integer_min: 1, number_value_type: "integer" },
  { number_integer_min: 1, number_value_type: "integer" },
  { number_decimal_max: 2.5, number_decimal_min: 1.5, number_value_type: "decimal" }
] as const satisfies readonly GrantRevisionValues[];

const grantRefused = [
  { number_integer_min: 1, number_value_type: null },
  { number_decimal_max: 1, number_value_type: null },
  { number_integer_max: 2, number_integer_min: 1, number_value_type: null },
  { number_decimal_min: 1, number_value_type: "integer" },
  { number_integer_min: 1, number_value_type: "decimal" }
] as const satisfies readonly GrantRevisionValues[];

const layerAccepted = [
  { custom_minutes: null, period: null, window_kind: "cycle" },
  { custom_minutes: CUSTOM_MINUTES, period: "custom", window_kind: "calendar" },
  { custom_minutes: null, period: "daily", window_kind: "calendar" }
] as const satisfies readonly LayerValues[];

const layerRefused = [
  { custom_minutes: CUSTOM_MINUTES, period: null, window_kind: "cycle" },
  { custom_minutes: null, period: "custom", window_kind: "calendar" },
  { custom_minutes: 0, period: "custom", window_kind: "calendar" },
  { custom_minutes: ABOVE_MAXIMUM_MINUTES, period: "custom", window_kind: "calendar" },
  { custom_minutes: CUSTOM_MINUTES, period: "daily", window_kind: "calendar" }
] as const satisfies readonly LayerValues[];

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

const engineOf = ({ db }: { db: Kysely<unknown> }): Engine => db.withSchema(ENGINE_SCHEMA).withTables<EngineDB>();

// The name of the constraint that refused the statement, or null when it was accepted.
const refusedBy = async ({ statement }: { statement: Promise<unknown> }) => {
  try {
    await statement;

    return null;
  } catch (error) {
    if (error instanceof DatabaseError) {
      return error.constraint ?? error.message;
    }

    throw error;
  }
};

const createEntitlement = async ({ engine }: { engine: Engine }) => {
  const planDef = await engine
    .insertInto("plan_defs")
    .values({ assignment_entity_type: "individual", key: "plan" })
    .returning("id")
    .executeTakeFirstOrThrow();
  const planRevision = await engine
    .insertInto("plan_def_revisions")
    .values({ cycle_period: "monthly", plan_def_id: planDef.id, revision: 1 })
    .returning("id")
    .executeTakeFirstOrThrow();
  const limitDef = await engine
    .insertInto("limit_defs")
    .values({ key: "limit", type: "capacity" })
    .returning("id")
    .executeTakeFirstOrThrow();
  const limitRevision = await engine
    .insertInto("limit_def_revisions")
    .values({ limit_def_id: limitDef.id, revision: 1 })
    .returning("id")
    .executeTakeFirstOrThrow();
  const entitlement = await engine
    .insertInto("revision_entitlements")
    .values({
      limit_def_id: limitDef.id,
      limit_def_revision_id: limitRevision.id,
      plan_def_revision_id: planRevision.id
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  return { entitlementId: entitlement.id, limitDefId: limitDef.id, limitRevisionId: limitRevision.id };
};

const insertEach = async ({
  insert,
  rows
}: {
  insert: (args: { index: number; row: LayerValues }) => Promise<unknown>;
  rows: readonly LayerValues[];
}) => {
  const outcomes: Awaited<ReturnType<typeof refusedBy>>[] = [];

  for (const [index, row] of rows.entries()) {
    outcomes.push(await refusedBy({ statement: insert({ index, row }) }));
  }

  return outcomes;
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

  it("refuses a grant number revision whose bounds do not match its type", async () => {
    await withTestDatabase(async ({ db }) => {
      await prepare({ db });
      const engine = engineOf({ db });
      const grantDef = await engine
        .insertInto("grant_defs")
        .values({ key: "grant", type: "number" })
        .returning("id")
        .executeTakeFirstOrThrow();
      const insert = ({ index, values }: { index: number; values: GrantRevisionValues }) =>
        refusedBy({
          statement: engine
            .insertInto("grant_def_revisions")
            .values({ grant_def_id: grantDef.id, revision: index + 1, ...values })
            .execute()
        });

      const refused = await Promise.all(grantRefused.map((values, index) => insert({ index, values })));
      const accepted = await Promise.all(
        grantAccepted.map((values, index) => insert({ index: index + grantRefused.length, values }))
      );

      expect(refused).toStrictEqual(grantRefused.map(() => GRANT_NUMBER_FIELDS_CHECK));
      expect(accepted).toStrictEqual(grantAccepted.map(() => null));
    });
  });

  it("refuses an individual layer whose custom minutes do not match its period", async () => {
    await withTestDatabase(async ({ db }) => {
      await prepare({ db });
      const engine = engineOf({ db });
      const { entitlementId, limitRevisionId } = await createEntitlement({ engine });
      const insert = ({ index, row }: { index: number; row: LayerValues }) =>
        engine
          .insertInto("limit_individual_layers")
          .values({
            ...row,
            entitlement_id: entitlementId,
            layer_key: `layer-${index}`,
            limit_def_revision_id: limitRevisionId,
            ordinal: row.window_kind === "cycle" ? 1 : index + 2
          })
          .execute();

      const refused = await insertEach({ insert, rows: layerRefused });
      const accepted = await insertEach({ insert, rows: layerAccepted });

      expect(refused).toStrictEqual(layerRefused.map(() => LIMIT_LAYER_MINUTES_CHECK));
      expect(accepted).toStrictEqual(layerAccepted.map(() => null));
    });
  });

  it("refuses a pool layer whose custom minutes do not match its period", async () => {
    await withTestDatabase(async ({ db }) => {
      await prepare({ db });
      const engine = engineOf({ db });
      const { entitlementId, limitDefId } = await createEntitlement({ engine });
      const pool = await engine
        .insertInto("pools")
        .values({
          entitlement_id: entitlementId,
          key: "pool",
          kind: "shared",
          limit_def_id: limitDefId,
          sibling_priority: 0
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const insert = ({ index, row }: { index: number; row: LayerValues }) =>
        engine
          .insertInto("pool_layers")
          .values({
            ...row,
            layer_key: `layer-${index}`,
            ordinal: row.window_kind === "cycle" ? 1 : index + 2,
            pool_id: pool.id
          })
          .execute();

      const refused = await insertEach({ insert, rows: layerRefused });
      const accepted = await insertEach({ insert, rows: layerAccepted });

      expect(refused).toStrictEqual(layerRefused.map(() => POOL_LAYER_MINUTES_CHECK));
      expect(accepted).toStrictEqual(layerAccepted.map(() => null));
    });
  });
});
