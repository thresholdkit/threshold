import type { ColumnDefinitionBuilder, ForeignKeyConstraintBuilder, Kysely } from "kysely";

import { buildCheckExpression } from "../expressions/checkExpression";
import { engineEnum, now, randomUuid } from "../expressions/columnTypes";

const KEY_PATTERN =
  "^[abcdefghijklmnopqrstuvwxyz]([abcdefghijklmnopqrstuvwxyz0123456789-]*[abcdefghijklmnopqrstuvwxyz0123456789])?$";
const MAXIMUM_SAFE_INTEGER = 9_007_199_254_740_991;
const DESCRIPTION_TYPE = "varchar(200)";

const enums = {
  entity_type: ["group", "individual"],
  grant_def_type: ["boolean", "enum", "enumSet", "number"],
  layer_period: ["hourly", "daily", "weekly", "monthly", "custom"],
  layer_window_kind: ["cycle", "calendar", "rolling", "firstUse"],
  limit_def_type: ["capacity", "usage"],
  number_value_type: ["decimal", "integer"],
  plan_cycle_period: ["monthly", "quarterly", "yearly"],
  pool_kind: ["shared", "individual"]
} as const;

const notNull = (column: ColumnDefinitionBuilder) => column.notNull();
const identifier = (column: ColumnDefinitionBuilder) => column.notNull().defaultTo(randomUuid);
const nowDefault = (column: ColumnDefinitionBuilder) => column.notNull().defaultTo(now);
const description = (column: ColumnDefinitionBuilder) => column.notNull().defaultTo("");
const cascade = (constraint: ForeignKeyConstraintBuilder) => constraint.onDelete("cascade");
const deferred = (constraint: ForeignKeyConstraintBuilder) => constraint.deferrable().initiallyDeferred();

const keyCheck = buildCheckExpression(({ eb, literal }) => eb("key", "~", literal(KEY_PATTERN)));
const revisionCheck = buildCheckExpression(({ eb, literal }) => eb("revision", ">", literal(0)));

const grantNumberFieldsCheck = buildCheckExpression(({ eb, literal }) => {
  const nullColumns = (columns: string[]) => columns.map((column) => eb(column, "is", null));
  const orderedOrOpen = ({ max, min }: { max: string; min: string }) =>
    eb.or([eb(min, "is", null), eb(max, "is", null), eb(min, "<=", eb.ref(max))]);
  const valueTypeIs = (valueType: string) => eb(eb.cast("number_value_type", "text"), "=", literal(valueType));
  const integerBounds = ["number_integer_min", "number_integer_max"];
  const decimalBounds = ["number_decimal_min", "number_decimal_max"];

  return eb.or([
    eb.and([eb("number_value_type", "is", null), ...nullColumns([...integerBounds, ...decimalBounds])]),
    eb.and([
      valueTypeIs("integer"),
      ...nullColumns(decimalBounds),
      orderedOrOpen({ max: "number_integer_max", min: "number_integer_min" })
    ]),
    eb.and([
      valueTypeIs("decimal"),
      ...nullColumns(integerBounds),
      orderedOrOpen({ max: "number_decimal_max", min: "number_decimal_min" })
    ])
  ]);
});

const grantNumberRangeCheck = buildCheckExpression(({ eb, literal }) => {
  const integerWithinRange = (column: string) => {
    const atLeast = eb(column, ">=", literal(-MAXIMUM_SAFE_INTEGER));
    const atMost = eb(column, "<=", literal(MAXIMUM_SAFE_INTEGER));

    return eb.or([eb(column, "is", null), eb.and([atLeast, atMost])]);
  };
  const decimalFinite = (column: string) => {
    const aboveMinimum = eb(column, ">", literal("-Infinity"));
    const belowMaximum = eb(column, "<", literal("Infinity"));

    return eb.or([eb(column, "is", null), eb.and([aboveMinimum, belowMaximum])]);
  };

  return eb.and([
    integerWithinRange("number_integer_min"),
    integerWithinRange("number_integer_max"),
    decimalFinite("number_decimal_min"),
    decimalFinite("number_decimal_max")
  ]);
});

const allowanceOrderCheck = buildCheckExpression(({ eb }) =>
  eb.or([
    eb("min_allowance", "is", null),
    eb("max_allowance", "is", null),
    eb("min_allowance", "<=", eb.ref("max_allowance"))
  ])
);

const allowanceSafeRangeCheck = buildCheckExpression(({ eb, literal }) => {
  const withinRange = (column: string) => {
    const atLeast = eb(column, ">=", literal(0));
    const atMost = eb(column, "<=", literal(MAXIMUM_SAFE_INTEGER));

    return eb.or([eb(column, "is", null), eb.and([atLeast, atMost])]);
  };

  return eb.and([withinRange("min_allowance"), withinRange("max_allowance")]);
});

export const up = async (db: Kysely<unknown>) => {
  await db.withSchema("engine").schema.createSchema("engine").ifNotExists().execute();

  for (const [name, values] of Object.entries(enums)) {
    await db
      .withSchema("engine")
      .schema.createType(name)
      .asEnum([...values])
      .execute();
  }

  await db
    .withSchema("engine")
    .schema.createTable("grant_defs")
    .addColumn("id", "uuid", identifier)
    .addColumn("key", "varchar(255)", notNull)
    .addColumn("type", engineEnum("grant_def_type"), notNull)
    .addColumn("created_at", "timestamptz", nowDefault)
    .addPrimaryKeyConstraint("grant_defs_pkey", ["id"])
    .execute();
  // Definition keys are not unique: removed definitions and repeated keys stay in the table, and renames pass through temporary duplicates, so a unique constraint would break both.
  await db.withSchema("engine").schema.createIndex("grant_defs_key_idx").on("grant_defs").column("key").execute();

  await db
    .withSchema("engine")
    .schema.createTable("limit_defs")
    .addColumn("id", "uuid", identifier)
    .addColumn("key", "varchar(255)", notNull)
    .addColumn("type", engineEnum("limit_def_type"), notNull)
    .addColumn("created_at", "timestamptz", nowDefault)
    .addPrimaryKeyConstraint("limit_defs_pkey", ["id"])
    .execute();
  await db.withSchema("engine").schema.createIndex("limit_defs_key_idx").on("limit_defs").column("key").execute();

  await db
    .withSchema("engine")
    .schema.createTable("plan_defs")
    .addColumn("id", "uuid", identifier)
    .addColumn("key", "varchar(30)", notNull)
    .addColumn("assignment_entity_type", engineEnum("entity_type"), notNull)
    .addColumn("created_at", "timestamptz", nowDefault)
    .addPrimaryKeyConstraint("plan_defs_pkey", ["id"])
    .execute();
  await db.withSchema("engine").schema.createIndex("plan_defs_key_idx").on("plan_defs").column("key").execute();

  await db
    .withSchema("engine")
    .schema.createTable("namespaces")
    .addColumn("id", "uuid", identifier)
    .addColumn("key", "varchar(50)", notNull)
    .addColumn("created_at", "timestamptz", nowDefault)
    .addPrimaryKeyConstraint("namespaces_pkey", ["id"])
    .addCheckConstraint("namespaces_key_pattern_check", keyCheck)
    .execute();
  await db.withSchema("engine").schema.createIndex("namespaces_key_idx").on("namespaces").column("key").execute();

  await db
    .withSchema("engine")
    .schema.createTable("entities")
    .addColumn("id", "uuid", identifier)
    .addColumn("type", engineEnum("entity_type"), notNull)
    .addColumn("external_id", "varchar(255)", notNull)
    .addColumn("created_at", "timestamptz", nowDefault)
    .addPrimaryKeyConstraint("entities_pkey", ["id"])
    .addUniqueConstraint("entities_external_id_unique", ["external_id"])
    .execute();

  await db
    .withSchema("engine")
    .schema.createTable("entitlements_tags")
    .addColumn("id", "uuid", identifier)
    .addColumn("name", "varchar(100)", notNull)
    .addColumn("created_at", "timestamptz", nowDefault)
    .addColumn("updated_at", "timestamptz", nowDefault)
    .addPrimaryKeyConstraint("entitlements_tags_pkey", ["id"])
    .addUniqueConstraint("entitlements_tags_name_unique", ["name"])
    .execute();

  await db
    .withSchema("engine")
    .schema.createTable("catalog_versions")
    .addColumn("version", "integer", notNull)
    .addColumn("migration_name", "varchar(255)", notNull)
    .addColumn("checksum", "char(64)", notNull)
    .addPrimaryKeyConstraint("catalog_versions_pkey", ["version"])
    .addUniqueConstraint("catalog_versions_migration_name_unique", ["migration_name"])
    .addCheckConstraint(
      "catalog_versions_version_check",
      buildCheckExpression(({ eb, literal }) => eb("version", ">=", literal(1)))
    )
    .execute();

  await db
    .withSchema("engine")
    .schema.createTable("grant_def_revisions")
    .addColumn("id", "uuid", identifier)
    .addColumn("revision", "integer", notNull)
    .addColumn("grant_def_id", "uuid", notNull)
    .addColumn("number_value_type", engineEnum("number_value_type"))
    .addColumn("number_integer_min", "bigint")
    .addColumn("number_integer_max", "bigint")
    .addColumn("number_decimal_min", "numeric(78, 2)")
    .addColumn("number_decimal_max", "numeric(78, 2)")
    .addColumn("created_at", "timestamptz", nowDefault)
    .addColumn("description", DESCRIPTION_TYPE, description)
    .addPrimaryKeyConstraint("grant_def_revisions_pkey", ["id"])
    .addUniqueConstraint("grant_def_revisions_grant_def_id_revision_unique", ["grant_def_id", "revision"])
    .addUniqueConstraint("grant_def_revisions_grant_def_id_id_unique", ["grant_def_id", "id"])
    .addForeignKeyConstraint("grant_def_revisions_grant_def_fk", ["grant_def_id"], "grant_defs", ["id"], cascade)
    .addCheckConstraint("grant_def_revisions_revision_check", revisionCheck)
    .addCheckConstraint("grant_def_revisions_number_fields_check", grantNumberFieldsCheck)
    .addCheckConstraint("grant_def_revisions_number_range_check", grantNumberRangeCheck)
    .execute();

  await db
    .withSchema("engine")
    .schema.createTable("grant_def_enum_values")
    .addColumn("id", "uuid", identifier)
    .addColumn("grant_def_revision_id", "uuid", notNull)
    .addColumn("value", "varchar(100)", notNull)
    .addColumn("created_at", "timestamptz", nowDefault)
    .addPrimaryKeyConstraint("grant_def_enum_values_pkey", ["id"])
    .addUniqueConstraint("grant_def_enum_values_grant_def_revision_id_value_unique", ["grant_def_revision_id", "value"])
    .addUniqueConstraint("grant_def_enum_values_grant_def_revision_id_id_unique", ["grant_def_revision_id", "id"])
    .addForeignKeyConstraint(
      "grant_def_enum_values_revision_fk",
      ["grant_def_revision_id"],
      "grant_def_revisions",
      ["id"],
      cascade
    )
    .execute();

  await db
    .withSchema("engine")
    .schema.createTable("limit_def_revisions")
    .addColumn("id", "uuid", identifier)
    .addColumn("revision", "integer", notNull)
    .addColumn("limit_def_id", "uuid", notNull)
    .addColumn("supports_cap_tolerance", "boolean", (column) => column.notNull().defaultTo(false))
    .addColumn("created_at", "timestamptz", nowDefault)
    .addColumn("min_allowance", "bigint")
    .addColumn("max_allowance", "bigint")
    .addColumn("description", DESCRIPTION_TYPE, description)
    .addPrimaryKeyConstraint("limit_def_revisions_pkey", ["id"])
    .addUniqueConstraint("limit_def_revisions_limit_def_id_revision_unique", ["limit_def_id", "revision"])
    .addUniqueConstraint("limit_def_revisions_limit_def_id_id_unique", ["limit_def_id", "id"])
    .addForeignKeyConstraint("limit_def_revisions_limit_def_fk", ["limit_def_id"], "limit_defs", ["id"], cascade)
    .addCheckConstraint("limit_def_revisions_revision_check", revisionCheck)
    .addCheckConstraint("limit_def_revisions_allowance_order_check", allowanceOrderCheck)
    .addCheckConstraint("limit_def_revisions_allowance_safe_range_check", allowanceSafeRangeCheck)
    .execute();

  await db
    .withSchema("engine")
    .schema.createTable("plan_def_revisions")
    .addColumn("id", "uuid", identifier)
    .addColumn("revision", "integer", notNull)
    .addColumn("plan_def_id", "uuid", notNull)
    .addColumn("created_at", "timestamptz", nowDefault)
    .addColumn("description", DESCRIPTION_TYPE, description)
    .addColumn("cycle_period", engineEnum("plan_cycle_period"), notNull)
    .addPrimaryKeyConstraint("plan_def_revisions_pkey", ["id"])
    .addUniqueConstraint("plan_def_revisions_plan_def_id_revision_unique", ["plan_def_id", "revision"])
    .addUniqueConstraint("plan_def_revisions_plan_def_id_id_unique", ["plan_def_id", "id"])
    .addForeignKeyConstraint("plan_def_revisions_plan_def_fk", ["plan_def_id"], "plan_defs", ["id"], cascade)
    .addCheckConstraint("plan_def_revisions_revision_check", revisionCheck)
    .execute();

  await db
    .withSchema("engine")
    .schema.createTable("namespace_revisions")
    .addColumn("id", "uuid", identifier)
    .addColumn("namespace_id", "uuid", notNull)
    .addColumn("revision", "integer", notNull)
    .addPrimaryKeyConstraint("namespace_revisions_pkey", ["id"])
    .addUniqueConstraint("namespace_revisions_namespace_id_revision_unique", ["namespace_id", "revision"])
    .addUniqueConstraint("namespace_revisions_namespace_id_id_unique", ["namespace_id", "id"])
    .addForeignKeyConstraint("namespace_revisions_namespace_fk", ["namespace_id"], "namespaces", ["id"], cascade)
    .addCheckConstraint("namespace_revisions_revision_check", revisionCheck)
    .execute();

  await db
    .withSchema("engine")
    .schema.createTable("dimensions")
    .addColumn("id", "uuid", identifier)
    .addColumn("namespace_id", "uuid", notNull)
    .addColumn("key", "varchar(50)", notNull)
    .addColumn("created_at", "timestamptz", nowDefault)
    .addPrimaryKeyConstraint("dimensions_pkey", ["id"])
    .addUniqueConstraint("dimensions_namespace_id_id_unique", ["namespace_id", "id"])
    .addForeignKeyConstraint("dimensions_namespace_fk", ["namespace_id"], "namespaces", ["id"], cascade)
    .addCheckConstraint("dimensions_key_pattern_check", keyCheck)
    .execute();
  await db
    .withSchema("engine")
    .schema.createIndex("dimensions_namespace_id_key_idx")
    .on("dimensions")
    .columns(["namespace_id", "key"])
    .execute();

  await db
    .withSchema("engine")
    .schema.createTable("dimension_values")
    .addColumn("id", "uuid", identifier)
    .addColumn("dimension_id", "uuid", notNull)
    .addColumn("key", "varchar(50)", notNull)
    .addColumn("created_at", "timestamptz", nowDefault)
    .addPrimaryKeyConstraint("dimension_values_pkey", ["id"])
    .addUniqueConstraint("dimension_values_dimension_id_id_unique", ["dimension_id", "id"])
    .addForeignKeyConstraint("dimension_values_dimension_fk", ["dimension_id"], "dimensions", ["id"], cascade)
    .addCheckConstraint("dimension_values_key_pattern_check", keyCheck)
    .execute();
  await db
    .withSchema("engine")
    .schema.createIndex("dimension_values_dimension_id_key_idx")
    .on("dimension_values")
    .columns(["dimension_id", "key"])
    .execute();

  await db
    .withSchema("engine")
    .schema.createTable("namespace_revision_dimensions")
    .addColumn("namespace_revision_id", "uuid", notNull)
    .addColumn("namespace_id", "uuid", notNull)
    .addColumn("dimension_id", "uuid", notNull)
    .addPrimaryKeyConstraint("namespace_revision_dimensions_pkey", ["namespace_revision_id", "dimension_id"])
    .addForeignKeyConstraint(
      "namespace_revision_dimensions_revision_fk",
      ["namespace_id", "namespace_revision_id"],
      "namespace_revisions",
      ["namespace_id", "id"],
      cascade
    )
    .addForeignKeyConstraint(
      "namespace_revision_dimensions_dimension_fk",
      ["namespace_id", "dimension_id"],
      "dimensions",
      ["namespace_id", "id"],
      deferred
    )
    .execute();
  await db
    .withSchema("engine")
    .schema.createIndex("namespace_revision_dimensions_dimension_idx")
    .on("namespace_revision_dimensions")
    .columns(["namespace_id", "dimension_id"])
    .execute();

  await db
    .withSchema("engine")
    .schema.createTable("namespace_revision_values")
    .addColumn("namespace_revision_id", "uuid", notNull)
    .addColumn("dimension_id", "uuid", notNull)
    .addColumn("dimension_value_id", "uuid", notNull)
    .addPrimaryKeyConstraint("namespace_revision_values_pkey", ["namespace_revision_id", "dimension_value_id"])
    .addForeignKeyConstraint(
      "namespace_revision_values_dimension_fk",
      ["namespace_revision_id", "dimension_id"],
      "namespace_revision_dimensions",
      ["namespace_revision_id", "dimension_id"],
      cascade
    )
    .addForeignKeyConstraint(
      "namespace_revision_values_value_fk",
      ["dimension_id", "dimension_value_id"],
      "dimension_values",
      ["dimension_id", "id"],
      deferred
    )
    .execute();
  await db
    .withSchema("engine")
    .schema.createIndex("namespace_revision_values_value_idx")
    .on("namespace_revision_values")
    .columns(["dimension_id", "dimension_value_id"])
    .execute();
};

export const down = async (db: Kysely<unknown>) => {
  await db.withSchema("engine").schema.dropSchema("engine").ifExists().cascade().execute();
};
