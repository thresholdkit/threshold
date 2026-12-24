// Only a server shows that Postgres accepts this DDL, what the catalog then holds, that down reverses it, and how a check evaluates NULL: a check that yields NULL accepts the row, and only Postgres runs that three-valued logic.
import { type EngineDB, ENGINE_SCHEMA, engineTrack } from "@thresholdkit/engine";
import { createItWithDatabase, itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { type Insertable, Kysely, PostgresDialect } from "kysely";
import { Migrator, NO_MIGRATIONS } from "kysely/migration";
import { DatabaseError, Pool } from "pg";
import { describe, expect } from "vite-plus/test";

import type { ComponentDescriptor } from "./componentDescriptor";

import { anyOf } from "../expressions/anyOf";
import { jsonObjectAgg } from "../expressions/jsonObjectAgg";
import { reconcileModes } from "../tenants/storageHooks";
import { LEDGER_SCHEMA, ledgerTableNames, readLedgers } from "./ledgers";
import { prepareStorage } from "./prepareStorage";

const ID_COLUMN_COUNT = 16;
const MIGRATION_COUNT = 5;
const TABLE_COUNT = 38;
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
  "pg_catalog.pg_index": { indexrelid: number; indisvalid: boolean };
  "pg_catalog.pg_namespace": { nspname: string; oid: number };
  "pg_catalog.pg_tables": { schemaname: string; tablename: string };
  "pg_catalog.pg_type": { oid: number; typname: string; typnamespace: number; typtype: string };
};

const GRANT_NUMBER_FIELDS_CHECK = "grant_def_revisions_number_fields_check";
const GRANT_REVISION_KIND_FK = "grant_def_revisions_grant_def_fk";
const GRANT_KIND_CHECK = "grant_rule_values_kind_check";
const GRANT_INTEGER_RANGE_CHECK = "grant_rule_values_integer_safe_range_check";
const GRANT_PLAN_FK = "grant_rule_values_plan_grant_fk";
const GRANT_DECIMAL_FINITE_CHECK = "grant_rule_values_decimal_finite_check";
const GRANT_ENUM_SELECTION_TYPE_CHECK = "grant_rule_enum_selections_type_check";
const GRANT_REVISION_RANGE_CHECK = "grant_def_revisions_number_range_check";
const LIMIT_LAYER_MINUTES_CHECK = "limit_individual_layers_custom_minutes_check";
const POOL_LAYER_MINUTES_CHECK = "pool_layers_custom_minutes_check";
const CUSTOM_MINUTES = 30;
const ABOVE_MAXIMUM_MINUTES = 565_921;
const NOT_NULL_VIOLATION = "23502";
const LOCK_TIMEOUT_MS = 1000;
// The notice PostgreSQL sends when it cuts an identifier to 63 bytes.
const NAME_TOO_LONG = "42622";
const RELATION_KIND_TABLE = "r";

const NEW_INDEX_DEFINITIONS = {
  grant_rule_enum_selections_option_idx: `CREATE INDEX grant_rule_enum_selections_option_idx ON ${ENGINE_SCHEMA}.grant_rule_enum_selections USING btree (grant_def_revision_id, option_id)`,
  grant_rule_values_option_idx: `CREATE INDEX grant_rule_values_option_idx ON ${ENGINE_SCHEMA}.grant_rule_values USING btree (grant_def_revision_id, enum_option_id)`,
  grant_rule_values_plan_grant_idx: `CREATE INDEX grant_rule_values_plan_grant_idx ON ${ENGINE_SCHEMA}.grant_rule_values USING btree (plan_def_revision_id, grant_def_id)`,
  plan_revision_grants_grant_revision_idx: `CREATE INDEX plan_revision_grants_grant_revision_idx ON ${ENGINE_SCHEMA}.plan_revision_grants USING btree (grant_def_id, grant_def_revision_id)`
} as const;

const NOT_NULL_COLUMNS = [
  ["grant_defs", "type"],
  ["grant_def_revisions", "grant_type"],
  ["plan_revision_grants", "plan_def_revision_id"],
  ["plan_revision_grants", "grant_def_id"],
  ["plan_revision_grants", "grant_def_revision_id"],
  ["plan_revision_grants", "grant_type"],
  ["grant_rule_values", "grant_rule_id"],
  ["grant_rule_values", "plan_def_revision_id"],
  ["grant_rule_values", "grant_def_id"],
  ["grant_rule_values", "grant_def_revision_id"],
  ["grant_rule_values", "grant_type"],
  ["grant_rule_enum_selections", "grant_rule_id"],
  ["grant_rule_enum_selections", "grant_def_id"],
  ["grant_rule_enum_selections", "grant_def_revision_id"],
  ["grant_rule_enum_selections", "grant_type"],
  ["grant_rule_enum_selections", "option_id"],
  ["revision_entitlements", "limit_def_id"],
  ["revision_entitlements", "limit_def_revision_id"]
] as const;

// pg_constraint.confdeltype codes: "c" is CASCADE, "r" is RESTRICT.
const DELETE_ACTION_CODES = { cascade: "c", restrict: "r" } as const;

const FOREIGN_KEY_DELETE_ACTIONS = {
  grant_def_revisions_grant_def_fk: DELETE_ACTION_CODES.cascade,
  grant_rule_enum_selections_option_fk: DELETE_ACTION_CODES.restrict,
  grant_rule_enum_selections_value_fk: DELETE_ACTION_CODES.cascade,
  grant_rule_values_option_fk: DELETE_ACTION_CODES.restrict,
  grant_rule_values_plan_grant_fk: DELETE_ACTION_CODES.cascade,
  grant_rule_values_rule_plan_revision_fk: DELETE_ACTION_CODES.cascade,
  plan_revision_grants_grant_revision_fk: DELETE_ACTION_CODES.restrict,
  plan_revision_grants_plan_revision_fk: DELETE_ACTION_CODES.cascade
} as const;

type Engine = Kysely<EngineDB>;
type GrantType = EngineDB["grant_defs"]["type"];
type GrantRevisionValues = Omit<Insertable<EngineDB["grant_def_revisions"]>, "grant_def_id" | "revision">;
type ValueScalars = Partial<
  Pick<Insertable<EngineDB["grant_rule_values"]>, "boolean_value" | "number_decimal_value" | "number_integer_value">
>;
type ValueCase = { definitionType: GrantType; grantType: GrantType; scalars?: ValueScalars; withOption?: boolean };
type RevisionCase = { definitionType: GrantType; values: GrantRevisionValues };
type LayerValues = Pick<Insertable<EngineDB["pool_layers"]>, "custom_minutes" | "period" | "window_kind">;

const revisionAccepted: readonly RevisionCase[] = [
  { definitionType: "boolean", values: { grant_type: "boolean" } },
  { definitionType: "enum", values: { grant_type: "enum" } },
  { definitionType: "integer", values: { grant_type: "integer", number_integer_max: 5, number_integer_min: 1 } },
  { definitionType: "decimal", values: { grant_type: "decimal", number_decimal_max: 2.5, number_decimal_min: 1.5 } }
];

const revisionRefused: readonly (RevisionCase & { constraint: string })[] = [
  {
    constraint: GRANT_NUMBER_FIELDS_CHECK,
    definitionType: "boolean",
    values: { grant_type: "boolean", number_integer_min: 1 }
  },
  {
    constraint: GRANT_NUMBER_FIELDS_CHECK,
    definitionType: "integer",
    values: { grant_type: "integer", number_decimal_min: 1.5 }
  },
  {
    constraint: GRANT_NUMBER_FIELDS_CHECK,
    definitionType: "decimal",
    values: { grant_type: "decimal", number_integer_max: 2, number_integer_min: 1 }
  },
  {
    constraint: GRANT_NUMBER_FIELDS_CHECK,
    definitionType: "integer",
    values: { grant_type: "integer", number_integer_max: 1, number_integer_min: 2 }
  },
  {
    constraint: GRANT_REVISION_KIND_FK,
    definitionType: "decimal",
    values: { grant_type: "integer", number_integer_min: 1 }
  },
  {
    constraint: GRANT_NUMBER_FIELDS_CHECK,
    definitionType: "enum",
    values: { grant_type: "enum", number_integer_min: 1 }
  },
  {
    constraint: GRANT_NUMBER_FIELDS_CHECK,
    definitionType: "enumSet",
    values: { grant_type: "enumSet", number_decimal_max: 2.5 }
  },
  {
    constraint: GRANT_REVISION_RANGE_CHECK,
    definitionType: "decimal",
    values: { grant_type: "decimal", number_decimal_min: "NaN" }
  }
];

const valueAccepted: readonly ValueCase[] = [
  { definitionType: "boolean", grantType: "boolean", scalars: { boolean_value: true } },
  { definitionType: "integer", grantType: "integer", scalars: { number_integer_value: 5 } },
  { definitionType: "decimal", grantType: "decimal", scalars: { number_decimal_value: 1.5 } },
  { definitionType: "enum", grantType: "enum", withOption: true }
];

const valueRefused: readonly (ValueCase & { constraint: string })[] = [
  { constraint: GRANT_KIND_CHECK, definitionType: "boolean", grantType: "boolean" },
  {
    constraint: GRANT_KIND_CHECK,
    definitionType: "integer",
    grantType: "integer",
    scalars: { number_decimal_value: 1.5 }
  },
  {
    constraint: GRANT_KIND_CHECK,
    definitionType: "decimal",
    grantType: "decimal",
    scalars: { number_integer_value: 2 }
  },
  { constraint: GRANT_KIND_CHECK, definitionType: "enum", grantType: "enum" },
  {
    constraint: GRANT_DECIMAL_FINITE_CHECK,
    definitionType: "decimal",
    grantType: "decimal",
    scalars: { number_decimal_value: "NaN" }
  },
  { constraint: GRANT_KIND_CHECK, definitionType: "enumSet", grantType: "enumSet", withOption: true },
  {
    constraint: GRANT_PLAN_FK,
    definitionType: "integer",
    grantType: "decimal",
    scalars: { number_decimal_value: 1.5 }
  },
  {
    constraint: GRANT_INTEGER_RANGE_CHECK,
    definitionType: "integer",
    grantType: "integer",
    scalars: { number_integer_value: "9007199254740992" }
  }
];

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

const itWithEngine = createItWithDatabase(({ db }) => prepare({ db }));

const listTables = async ({ db }: { db: Kysely<unknown> }) => {
  const { tables } = await db
    .withTables<CatalogTables>()
    .selectNoFrom((eb) =>
      eb
        .fn<string[]>("array", [
          eb
            .selectFrom("pg_catalog.pg_tables")
            // The driver does not parse an array of the catalog's name type.
            .select((table) => table.cast<string>("tablename", "text").as("table"))
            .where("schemaname", "=", ENGINE_SCHEMA)
            .orderBy("tablename")
        ])
        .as("tables")
    )
    .executeTakeFirstOrThrow();

  return tables;
};

const engineColumns = ({ db }: { db: Kysely<unknown> }) =>
  db
    .withTables<CatalogTables>()
    .selectFrom("information_schema.columns")
    .select([
      "column_default as columnDefault",
      "column_name as columnName",
      "data_type as dataType",
      "table_name as tableName"
    ])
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
  const planRevisionId = await createPlanRevision({ engine });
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
      plan_def_revision_id: planRevisionId
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  return { entitlementId: entitlement.id, limitDefId: limitDef.id, limitRevisionId: limitRevision.id };
};

const insertEach = async <Row>({
  insert,
  rows
}: {
  insert: (args: { index: number; row: Row }) => Promise<unknown>;
  rows: readonly Row[];
}) => {
  const outcomes: Awaited<ReturnType<typeof refusedBy>>[] = [];

  for (const [index, row] of rows.entries()) {
    outcomes.push(await refusedBy({ statement: insert({ index, row }) }));
  }

  return outcomes;
};

const createPlanRevision = async ({ engine }: { engine: Engine }) => {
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

  return planRevision.id;
};

// Each case gets its own definition, revision, option, plan grant and rule, so one refused row cannot mask another.
const createValueSetup = async ({
  definitionType,
  engine,
  index,
  planRevisionId
}: {
  definitionType: GrantType;
  engine: Engine;
  index: number;
  planRevisionId: string;
}) => {
  const grantDef = await engine
    .insertInto("grant_defs")
    .values({ key: `grant-${index}`, type: definitionType })
    .returning("id")
    .executeTakeFirstOrThrow();
  const grantRevision = await engine
    .insertInto("grant_def_revisions")
    .values({ grant_def_id: grantDef.id, grant_type: definitionType, revision: 1 })
    .returning("id")
    .executeTakeFirstOrThrow();
  const option = await engine
    .insertInto("grant_def_enum_values")
    .values({ grant_def_revision_id: grantRevision.id, value: "option" })
    .returning("id")
    .executeTakeFirstOrThrow();
  await engine
    .insertInto("plan_revision_grants")
    .values({
      grant_def_id: grantDef.id,
      grant_def_revision_id: grantRevision.id,
      grant_type: definitionType,
      plan_def_revision_id: planRevisionId
    })
    .execute();
  const rule = await engine
    .insertInto("grant_rules")
    .values({ key: `rule-${index}`, plan_def_revision_id: planRevisionId, priority: index + 1 })
    .returning("id")
    .executeTakeFirstOrThrow();

  return { grantDefId: grantDef.id, grantRevisionId: grantRevision.id, optionId: option.id, ruleId: rule.id };
};

const insertValue = async ({
  engine,
  index,
  planRevisionId,
  value
}: {
  engine: Engine;
  index: number;
  planRevisionId: string;
  value: ValueCase;
}) => {
  const setup = await createValueSetup({
    definitionType: value.definitionType,
    engine,
    index,
    planRevisionId
  });

  return engine
    .insertInto("grant_rule_values")
    .values({
      ...value.scalars,
      ...(value.withOption === true ? { enum_option_id: setup.optionId } : {}),
      grant_def_id: setup.grantDefId,
      grant_def_revision_id: setup.grantRevisionId,
      grant_rule_id: setup.ruleId,
      grant_type: value.grantType,
      plan_def_revision_id: planRevisionId
    })
    .execute();
};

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

// The definition of each of these indexes, by its name.
const readIndexDefinitions = async ({ db, names }: { db: Kysely<unknown>; names: string[] }) => {
  const { definitions } = await db
    .withTables<CatalogTables>()
    .selectFrom("pg_catalog.pg_indexes")
    .select((eb) => jsonObjectAgg({ key: eb.ref("indexname"), value: eb.ref("indexdef") }).as("definitions"))
    .where("schemaname", "=", ENGINE_SCHEMA)
    .where("indexname", "=", anyOf(names))
    .executeTakeFirstOrThrow();

  return definitions;
};

// What a delete does through each of these foreign keys, by its name.
const readDeleteActions = async ({ db, names }: { db: Kysely<unknown>; names: string[] }) => {
  const { actions } = await db
    .withTables<CatalogTables>()
    .selectFrom("pg_catalog.pg_constraint as k")
    .innerJoin("pg_catalog.pg_namespace as n", "n.oid", "k.connamespace")
    .select((eb) => jsonObjectAgg({ key: eb.ref("k.conname"), value: eb.ref("k.confdeltype") }).as("actions"))
    .where("n.nspname", "=", ENGINE_SCHEMA)
    .where("k.conname", "=", anyOf(names))
    .executeTakeFirstOrThrow();

  return actions;
};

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

  itWithEngine("has no tenant column", async ({ database: { db } }) => {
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

  itWithEngine("gives every id column a uuid type and a gen_random_uuid() default", async ({ database: { db } }) => {
    const idColumns = await engineColumns({ db }).where("column_name", "=", "id").execute();
    const wrong = idColumns.filter(
      ({ columnDefault, dataType }) => dataType !== UUID_TYPE || columnDefault !== UUID_DEFAULT
    );

    expect(wrong).toStrictEqual([]);
    expect(idColumns).toHaveLength(ID_COLUMN_COUNT);
    expect(idColumns.map(({ tableName }) => tableName).toSorted()).toStrictEqual(idTables);
  });

  itWithEngine("keeps the ledger in one table", async ({ database: { db } }) => {
    const { ledgerColumns } = await db
      .withTables<CatalogTables>()
      .selectNoFrom((eb) =>
        eb
          .fn<string[]>("array", [
            eb
              .selectFrom("information_schema.columns")
              .select((column) => column.cast<string>("column_name", "text").as("name"))
              .where("table_schema", "=", ENGINE_SCHEMA)
              .where("table_name", "=", "catalog_versions")
              .orderBy("column_name")
          ])
          .as("ledgerColumns")
      )
      .executeTakeFirstOrThrow();
    const staleTables = await db
      .withTables<CatalogTables>()
      .selectFrom("pg_catalog.pg_tables")
      .select("tablename")
      .where("schemaname", "=", ENGINE_SCHEMA)
      .where((eb) => eb.or([eb("tablename", "=", "catalog_applied_migrations"), eb("tablename", "like", "%balance%")]))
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

    expect(ledgerColumns).toStrictEqual(["checksum", "migration_name", "version"]);
    expect(staleTables).toStrictEqual([]);
    expect(staleEnums).toStrictEqual([]);
  });

  itWithEngine("has only valid btree indexes and no nulling foreign key", async ({ database: { db } }) => {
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

  itWithDatabase("down reverses each migration", async ({ database: { db } }) => {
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

  itWithEngine("accepts a grant revision whose bounds and kind match its definition", async ({ database: { db } }) => {
    const engine = engineOf({ db });

    const accepted = await insertEach({
      insert: async ({ index, row }) => {
        const grantDef = await engine
          .insertInto("grant_defs")
          .values({ key: `revision-${index}`, type: row.definitionType })
          .returning("id")
          .executeTakeFirstOrThrow();

        return engine
          .insertInto("grant_def_revisions")
          .values({ ...row.values, grant_def_id: grantDef.id, revision: 1 })
          .execute();
      },
      rows: revisionAccepted
    });

    expect(accepted).toStrictEqual(revisionAccepted.map(() => null));
  });

  itWithEngine(
    "refuses a grant revision whose bounds or kind do not match its definition",
    async ({ database: { db } }) => {
      const engine = engineOf({ db });

      const refused = await insertEach({
        insert: async ({ index, row }) => {
          const grantDef = await engine
            .insertInto("grant_defs")
            .values({ key: `revision-${index}`, type: row.definitionType })
            .returning("id")
            .executeTakeFirstOrThrow();

          return engine
            .insertInto("grant_def_revisions")
            .values({ ...row.values, grant_def_id: grantDef.id, revision: 1 })
            .execute();
        },
        rows: revisionRefused
      });

      expect(refused).toStrictEqual(revisionRefused.map(({ constraint }) => constraint));
    }
  );

  itWithEngine("accepts a grant rule value that matches the kind of its plan grant", async ({ database: { db } }) => {
    const engine = engineOf({ db });
    const planRevisionId = await createPlanRevision({ engine });

    const accepted = await insertEach({
      insert: ({ index, row }) => insertValue({ engine, index, planRevisionId, value: row }),
      rows: valueAccepted
    });

    expect(accepted).toStrictEqual(valueAccepted.map(() => null));
  });

  itWithEngine(
    "refuses a grant rule value whose kind does not match its grant, one refusal per kind",
    async ({ database: { db } }) => {
      const engine = engineOf({ db });
      const planRevisionId = await createPlanRevision({ engine });

      const refused = await insertEach({
        insert: ({ index, row }) => insertValue({ engine, index, planRevisionId, value: row }),
        rows: valueRefused
      });

      expect(refused).toStrictEqual(valueRefused.map(({ constraint }) => constraint));
    }
  );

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
      await timedDb.destroy();
    }
  });

  itWithDatabase(
    "restores columns, constraints, indexes and enum types after down, and reproduces them on up",
    async ({ database: { db } }) => {
      const migrator = createMigrator({ db });
      const previous = await previousMigrationName();
      const latest = await latestMigrationName();

      expect(await migrationError({ migrator, name: previous })).toBeUndefined();
      const before = await catalogSnapshot({ db });
      expect(await migrationError({ migrator, name: latest })).toBeUndefined();
      const after = await catalogSnapshot({ db });
      expect(await migrationError({ migrator, name: previous })).toBeUndefined();
      const restored = await catalogSnapshot({ db });
      expect(await migrationError({ migrator, name: latest })).toBeUndefined();

      expect(restored).toStrictEqual(before);
      expect(await catalogSnapshot({ db })).toStrictEqual(after);
      expect(after).not.toStrictEqual(before);
    }
  );

  itWithDatabase(
    "adds the new indexes, NOT NULL columns and foreign key delete actions on up",
    async ({ database: { db } }) => {
      const migrator = createMigrator({ db });
      expect(await migrationError({ migrator, name: await latestMigrationName() })).toBeUndefined();
      const snapshot = await catalogSnapshot({ db });
      const indexDefinitions = await readIndexDefinitions({ db, names: Object.keys(NEW_INDEX_DEFINITIONS) });
      const deleteActions = await readDeleteActions({ db, names: Object.keys(FOREIGN_KEY_DELETE_ACTIONS) });
      const nullableColumns = NOT_NULL_COLUMNS.filter(
        ([table, column]) =>
          !snapshot.columns.some(
            ({ columnName, notNull, tableName }) => tableName === table && columnName === column && notNull
          )
      );

      expect({ deleteActions, indexDefinitions, nullableColumns }).toStrictEqual({
        deleteActions: FOREIGN_KEY_DELETE_ACTIONS,
        indexDefinitions: NEW_INDEX_DEFINITIONS,
        nullableColumns: []
      });
      expect(await listTables({ db })).toHaveLength(TABLE_COUNT);
    }
  );

  itWithEngine("refuses an option selection on a grant that is not an enum set", async ({ database: { db } }) => {
    const engine = engineOf({ db });
    const planRevisionId = await createPlanRevision({ engine });
    const setup = await createValueSetup({ definitionType: "enum", engine, index: 0, planRevisionId });
    await engine
      .insertInto("grant_rule_values")
      .values({
        enum_option_id: setup.optionId,
        grant_def_id: setup.grantDefId,
        grant_def_revision_id: setup.grantRevisionId,
        grant_rule_id: setup.ruleId,
        grant_type: "enum",
        plan_def_revision_id: planRevisionId
      })
      .execute();

    const refused = await refusedBy({
      statement: engine
        .insertInto("grant_rule_enum_selections")
        .values({
          grant_def_id: setup.grantDefId,
          grant_def_revision_id: setup.grantRevisionId,
          grant_rule_id: setup.ruleId,
          grant_type: "enum",
          option_id: setup.optionId
        })
        .execute()
    });

    expect(refused).toBe(GRANT_ENUM_SELECTION_TYPE_CHECK);
  });

  itWithEngine(
    "refuses an individual layer whose custom minutes do not match its period",
    async ({ database: { db } }) => {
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
    }
  );

  itWithEngine("refuses a pool layer whose custom minutes do not match its period", async ({ database: { db } }) => {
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
