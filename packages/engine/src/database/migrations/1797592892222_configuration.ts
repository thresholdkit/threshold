import type { ColumnDefinitionBuilder, ForeignKeyConstraintBuilder, Kysely } from "kysely";

import { ENGINE_SCHEMA } from "../engineSchema";
import { buildCheckExpression } from "../expressions/checkExpression";
import { engineEnum, now, randomUuid } from "../expressions/columnTypes";

const KEY_PATTERN =
  "^[abcdefghijklmnopqrstuvwxyz]([abcdefghijklmnopqrstuvwxyz0123456789-]*[abcdefghijklmnopqrstuvwxyz0123456789])?$";
const MAXIMUM_SAFE_INTEGER = 9_007_199_254_740_991;
const MAXIMUM_CUSTOM_MINUTES = 565_920;
const MAXIMUM_LAYER_ORDINAL = 5;
const MAXIMUM_PRIORITY = 32_767;
const MINIMUM_SIBLING_PRIORITY = -1;

const notNull = (column: ColumnDefinitionBuilder) => column.notNull();
const identifier = (column: ColumnDefinitionBuilder) => column.notNull().defaultTo(randomUuid);
const nowDefault = (column: ColumnDefinitionBuilder) => column.notNull().defaultTo(now);
const cascade = (constraint: ForeignKeyConstraintBuilder) => constraint.onDelete("cascade");
const restrict = (constraint: ForeignKeyConstraintBuilder) => constraint.onDelete("restrict");
const deferred = (constraint: ForeignKeyConstraintBuilder) => constraint.deferrable().initiallyDeferred();

const keyCheck = (column: string) => buildCheckExpression(({ eb, literal }) => eb(column, "~", literal(KEY_PATTERN)));

const nonNegativeSafeCheck = ({
  nullableColumns,
  requiredColumns
}: {
  nullableColumns: string[];
  requiredColumns: string[];
}) =>
  buildCheckExpression(({ eb, literal }) => {
    const withinRange = (column: string) => {
      const atLeast = eb(column, ">=", literal(0));
      const atMost = eb(column, "<=", literal(MAXIMUM_SAFE_INTEGER));

      return eb.and([atLeast, atMost]);
    };
    const nullableWithinRange = (column: string) => eb.or([eb(column, "is", null), withinRange(column)]);

    return eb.and([...requiredColumns.map(withinRange), ...nullableColumns.map(nullableWithinRange)]);
  });

const capToleranceCheck = buildCheckExpression(({ eb }) =>
  eb.or([eb("cap_tolerance", "is", null), eb("hard_cap", "is not", null)])
);

// Never NULL: `is not distinct from` keeps a NULL period from turning the check NULL, and a NULL check accepts the row.
const customMinutesCheck = buildCheckExpression(({ eb, literal }) => {
  const periodText = eb.cast("period", "text");
  const isCustom = eb(periodText, "is not distinct from", literal("custom"));
  const notCustom = eb(periodText, "is distinct from", literal("custom"));
  const hasMinutes = eb("custom_minutes", "is not", null);
  const atLeastOne = eb("custom_minutes", ">=", literal(1));
  const atMostMaximum = eb("custom_minutes", "<=", literal(MAXIMUM_CUSTOM_MINUTES));
  const customWithMinutes = eb.and([isCustom, hasMinutes, atLeastOne, atMostMaximum]);
  const otherWithoutMinutes = eb.and([notCustom, eb("custom_minutes", "is", null)]);

  return eb.or([customWithMinutes, otherWithoutMinutes]);
});

const cycleFirstCheck = buildCheckExpression(({ eb, literal }) => {
  const notCycle = eb(eb.cast("window_kind", "text"), "<>", literal("cycle"));

  return eb.or([notCycle, eb("ordinal", "=", literal(1))]);
});

const optionalLayerKeyCheck = buildCheckExpression(({ eb, literal }) =>
  eb.or([eb("layer_key", "is", null), eb("layer_key", "~", literal(KEY_PATTERN))])
);

const ordinalCheck = buildCheckExpression(({ eb, literal }) => {
  const atLeastOne = eb("ordinal", ">=", literal(1));
  const atMostMaximum = eb("ordinal", "<=", literal(MAXIMUM_LAYER_ORDINAL));

  return eb.and([atLeastOne, atMostMaximum]);
});

const periodCheck = buildCheckExpression(({ eb, literal }) => {
  const windowKindText = eb.cast("window_kind", "text");
  const isCycle = eb(windowKindText, "=", literal("cycle"));
  const notCycle = eb(windowKindText, "<>", literal("cycle"));
  const notRolling = eb(windowKindText, "<>", literal("rolling"));
  const notMonthly = eb(eb.cast("period", "text"), "<>", literal("monthly"));

  return eb.or([
    eb.and([isCycle, eb("period", "is", null)]),
    eb.and([notCycle, eb("period", "is not", null), eb.or([notRolling, notMonthly])])
  ]);
});

const sourceCheck = buildCheckExpression(({ eb }) =>
  eb.or([
    eb.and([
      eb("grant_def_id", "is not", null),
      eb("grant_def_revision_id", "is not", null),
      eb("limit_def_id", "is", null),
      eb("limit_def_revision_id", "is", null)
    ]),
    eb.and([
      eb("limit_def_id", "is not", null),
      eb("limit_def_revision_id", "is not", null),
      eb("grant_def_id", "is", null),
      eb("grant_def_revision_id", "is", null)
    ])
  ])
);

const baseRuleCheck = buildCheckExpression(({ eb, literal }) => {
  const isBase = eb.and([eb("key", "is", null), eb("priority", "=", literal(0))]);
  const isKeyed = eb.and([eb("key", "is not", null), eb("priority", "<>", literal(0))]);

  return eb.or([isBase, isKeyed]);
});

const priorityCheck = buildCheckExpression(({ eb, literal }) => {
  const atLeastZero = eb("priority", ">=", literal(0));
  const atMostMaximum = eb("priority", "<=", literal(MAXIMUM_PRIORITY));

  return eb.and([atLeastZero, atMostMaximum]);
});

const decimalFiniteCheck = buildCheckExpression(({ eb, literal }) => {
  const aboveMinimum = eb("number_decimal_value", ">", literal("-Infinity"));
  const belowMaximum = eb("number_decimal_value", "<", literal("Infinity"));

  return eb.or([eb("number_decimal_value", "is", null), eb.and([aboveMinimum, belowMaximum])]);
});

const integerSafeRangeCheck = buildCheckExpression(({ eb, literal }) => {
  const atLeast = eb("number_integer_value", ">=", literal(-MAXIMUM_SAFE_INTEGER));
  const atMost = eb("number_integer_value", "<=", literal(MAXIMUM_SAFE_INTEGER));

  return eb.or([eb("number_integer_value", "is", null), eb.and([atLeast, atMost])]);
});

const scalarCheck = buildCheckExpression(({ eb, literal }) => {
  const columns = ["boolean_value", "number_integer_value", "number_decimal_value"].map((column) => eb.ref(column));

  return eb(eb.fn("num_nonnulls", columns), "<=", literal(1));
});

const siblingPriorityCheck = buildCheckExpression(({ eb, literal }) =>
  eb("sibling_priority", ">=", literal(MINIMUM_SIBLING_PRIORITY))
);

const softCapRootCheck = buildCheckExpression(({ eb }) =>
  eb.or([eb("soft_cap", "is", null), eb("parent_pool_id", "is", null)])
);

const parentNotSelfCheck = buildCheckExpression(({ eb }) => eb("parent_pool_id", "<>", eb.ref("id")));

export const up = async (db: Kysely<unknown>) => {
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("revision_entitlements")
    .addColumn("id", "uuid", identifier)
    .addColumn("plan_def_revision_id", "uuid", notNull)
    .addColumn("grant_def_id", "uuid")
    .addColumn("grant_def_revision_id", "uuid")
    .addColumn("limit_def_id", "uuid")
    .addColumn("limit_def_revision_id", "uuid")
    .addColumn("created_at", "timestamptz", nowDefault)
    .addPrimaryKeyConstraint("revision_entitlements_pkey", ["id"])
    .addUniqueConstraint("revision_entitlements_plan_def_revision_id_grant_def_id_unique", [
      "plan_def_revision_id",
      "grant_def_id"
    ])
    .addUniqueConstraint("revision_entitlements_plan_def_revision_id_limit_def_id_unique", [
      "plan_def_revision_id",
      "limit_def_id"
    ])
    .addUniqueConstraint("revision_entitlements_id_plan_def_revision_id_unique", ["id", "plan_def_revision_id"])
    .addUniqueConstraint("revision_entitlements_id_grant_def_revision_id_unique", ["id", "grant_def_revision_id"])
    .addUniqueConstraint("revision_entitlements_id_limit_def_revision_id_unique", ["id", "limit_def_revision_id"])
    .addUniqueConstraint("revision_entitlements_id_limit_def_id_unique", ["id", "limit_def_id"])
    .addForeignKeyConstraint(
      "revision_entitlements_grant_revision_fk",
      ["grant_def_id", "grant_def_revision_id"],
      "grant_def_revisions",
      ["grant_def_id", "id"],
      restrict
    )
    .addForeignKeyConstraint(
      "revision_entitlements_limit_revision_fk",
      ["limit_def_id", "limit_def_revision_id"],
      "limit_def_revisions",
      ["limit_def_id", "id"],
      restrict
    )
    .addForeignKeyConstraint(
      "revision_entitlements_plan_revision_fk",
      ["plan_def_revision_id"],
      "plan_def_revisions",
      ["id"],
      cascade
    )
    .addCheckConstraint("revision_entitlements_source_check", sourceCheck)
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("revision_entitlements_grant_revision_idx")
    .on("revision_entitlements")
    .columns(["grant_def_id", "grant_def_revision_id"])
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("revision_entitlements_limit_revision_idx")
    .on("revision_entitlements")
    .columns(["limit_def_id", "limit_def_revision_id"])
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("plan_revision_limit_removals")
    .addColumn("plan_def_revision_id", "uuid", notNull)
    .addColumn("limit_def_id", "uuid", notNull)
    .addPrimaryKeyConstraint("plan_revision_limit_removals_pkey", ["plan_def_revision_id", "limit_def_id"])
    .addForeignKeyConstraint("plan_revision_limit_removals_limit_fk", ["limit_def_id"], "limit_defs", ["id"], cascade)
    .addForeignKeyConstraint(
      "plan_revision_limit_removals_plan_revision_fk",
      ["plan_def_revision_id"],
      "plan_def_revisions",
      ["id"],
      cascade
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("plan_revision_limit_removals_limit_idx")
    .on("plan_revision_limit_removals")
    .column("limit_def_id")
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("grant_rules")
    .addColumn("id", "uuid", identifier)
    .addColumn("plan_def_revision_id", "uuid", notNull)
    .addColumn("key", "varchar(50)")
    .addColumn("priority", "smallint", notNull)
    .addPrimaryKeyConstraint("grant_rules_pkey", ["id"])
    .addUniqueConstraint("grant_rules_plan_def_revision_id_key_unique", ["plan_def_revision_id", "key"])
    .addUniqueConstraint("grant_rules_plan_def_revision_id_priority_unique", ["plan_def_revision_id", "priority"])
    .addUniqueConstraint("grant_rules_id_plan_def_revision_id_unique", ["id", "plan_def_revision_id"])
    .addForeignKeyConstraint(
      "grant_rules_plan_revision_fk",
      ["plan_def_revision_id"],
      "plan_def_revisions",
      ["id"],
      cascade
    )
    .addCheckConstraint("grant_rules_base_rule_check", baseRuleCheck)
    .addCheckConstraint("grant_rules_key_pattern_check", keyCheck("key"))
    .addCheckConstraint("grant_rules_priority_check", priorityCheck)
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("grant_rule_conditions")
    .addColumn("grant_rule_id", "uuid", notNull)
    .addColumn("dimension_id", "uuid", notNull)
    .addColumn("dimension_value_id", "uuid", notNull)
    .addPrimaryKeyConstraint("grant_rule_conditions_pkey", ["grant_rule_id", "dimension_id"])
    .addForeignKeyConstraint("grant_rule_conditions_rule_fk", ["grant_rule_id"], "grant_rules", ["id"], cascade)
    .addForeignKeyConstraint(
      "grant_rule_conditions_value_fk",
      ["dimension_id", "dimension_value_id"],
      "dimension_values",
      ["dimension_id", "id"],
      deferred
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("grant_rule_conditions_value_idx")
    .on("grant_rule_conditions")
    .column("dimension_value_id")
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("grant_rule_values")
    .addColumn("grant_rule_id", "uuid", notNull)
    .addColumn("plan_def_revision_id", "uuid", notNull)
    .addColumn("entitlement_id", "uuid", notNull)
    .addColumn("grant_def_revision_id", "uuid", notNull)
    .addColumn("boolean_value", "boolean")
    .addColumn("number_integer_value", "bigint")
    .addColumn("number_decimal_value", "numeric(78, 2)")
    .addPrimaryKeyConstraint("grant_rule_values_pkey", ["grant_rule_id", "entitlement_id"])
    .addUniqueConstraint("grant_rule_values_rule_entitlement_revision_unique", [
      "grant_rule_id",
      "entitlement_id",
      "grant_def_revision_id"
    ])
    .addForeignKeyConstraint(
      "grant_rule_values_entitlement_plan_revision_fk",
      ["entitlement_id", "plan_def_revision_id"],
      "revision_entitlements",
      ["id", "plan_def_revision_id"],
      cascade
    )
    .addForeignKeyConstraint(
      "grant_rule_values_entitlement_grant_revision_fk",
      ["entitlement_id", "grant_def_revision_id"],
      "revision_entitlements",
      ["id", "grant_def_revision_id"],
      cascade
    )
    .addForeignKeyConstraint(
      "grant_rule_values_rule_plan_revision_fk",
      ["grant_rule_id", "plan_def_revision_id"],
      "grant_rules",
      ["id", "plan_def_revision_id"],
      cascade
    )
    .addCheckConstraint("grant_rule_values_decimal_finite_check", decimalFiniteCheck)
    .addCheckConstraint("grant_rule_values_scalar_check", scalarCheck)
    .addCheckConstraint("grant_rule_values_integer_safe_range_check", integerSafeRangeCheck)
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("grant_rule_values_entitlement_idx")
    .on("grant_rule_values")
    .column("entitlement_id")
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("grant_rule_enum_selections")
    .addColumn("grant_rule_id", "uuid", notNull)
    .addColumn("entitlement_id", "uuid", notNull)
    .addColumn("grant_def_revision_id", "uuid", notNull)
    .addColumn("option_id", "uuid", notNull)
    .addPrimaryKeyConstraint("grant_rule_enum_selections_pkey", ["grant_rule_id", "entitlement_id", "option_id"])
    .addForeignKeyConstraint(
      "grant_rule_enum_selections_option_fk",
      ["grant_def_revision_id", "option_id"],
      "grant_def_enum_values",
      ["grant_def_revision_id", "id"],
      restrict
    )
    .addForeignKeyConstraint(
      "grant_rule_enum_selections_value_fk",
      ["grant_rule_id", "entitlement_id", "grant_def_revision_id"],
      "grant_rule_values",
      ["grant_rule_id", "entitlement_id", "grant_def_revision_id"],
      cascade
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("grant_rule_enum_selections_option_idx")
    .on("grant_rule_enum_selections")
    .columns(["grant_def_revision_id", "option_id"])
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("limit_individual_layers")
    .addColumn("entitlement_id", "uuid", notNull)
    .addColumn("limit_def_revision_id", "uuid", notNull)
    .addColumn("ordinal", "smallint", notNull)
    .addColumn("layer_key", "varchar(50)", notNull)
    .addColumn("window_kind", engineEnum("layer_window_kind"), notNull)
    .addColumn("period", engineEnum("layer_period"))
    .addColumn("custom_minutes", "integer")
    .addPrimaryKeyConstraint("limit_individual_layers_pkey", ["entitlement_id", "ordinal"])
    .addUniqueConstraint("limit_individual_layers_entitlement_layer_key_unique", ["entitlement_id", "layer_key"])
    .addForeignKeyConstraint(
      "limit_individual_layers_entitlement_fk",
      ["entitlement_id", "limit_def_revision_id"],
      "revision_entitlements",
      ["id", "limit_def_revision_id"],
      cascade
    )
    .addCheckConstraint("limit_individual_layers_custom_minutes_check", customMinutesCheck)
    .addCheckConstraint("limit_individual_layers_cycle_first_check", cycleFirstCheck)
    .addCheckConstraint("limit_individual_layers_layer_key_check", optionalLayerKeyCheck)
    .addCheckConstraint("limit_individual_layers_ordinal_check", ordinalCheck)
    .addCheckConstraint("limit_individual_layers_period_check", periodCheck)
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("pools")
    .addColumn("id", "uuid", identifier)
    .addColumn("entitlement_id", "uuid", notNull)
    .addColumn("limit_def_id", "uuid", notNull)
    .addColumn("key", "varchar(50)", notNull)
    .addColumn("kind", engineEnum("pool_kind"), notNull)
    .addColumn("parent_pool_id", "uuid")
    .addColumn("sibling_priority", "smallint", notNull)
    .addColumn("soft_cap", "bigint")
    .addColumn("hard_cap", "bigint")
    .addColumn("cap_tolerance", "bigint")
    .addPrimaryKeyConstraint("pools_pkey", ["id"])
    .addUniqueConstraint("pools_entitlement_key_unique", ["entitlement_id", "key"])
    .addUniqueConstraint("pools_id_entitlement_unique", ["id", "entitlement_id"])
    .addUniqueConstraint(
      "pools_entitlement_parent_priority_unique",
      ["entitlement_id", "parent_pool_id", "sibling_priority"],
      (constraint) => constraint.nullsNotDistinct()
    )
    .addForeignKeyConstraint(
      "pools_entitlement_fk",
      ["entitlement_id", "limit_def_id"],
      "revision_entitlements",
      ["id", "limit_def_id"],
      cascade
    )
    .addForeignKeyConstraint(
      "pools_parent_fk",
      ["parent_pool_id", "entitlement_id"],
      "pools",
      ["id", "entitlement_id"],
      cascade
    )
    .addCheckConstraint("pools_cap_tolerance_check", capToleranceCheck)
    .addCheckConstraint(
      "pools_caps_check",
      nonNegativeSafeCheck({ nullableColumns: ["soft_cap", "hard_cap", "cap_tolerance"], requiredColumns: [] })
    )
    .addCheckConstraint("pools_key_pattern_check", keyCheck("key"))
    .addCheckConstraint("pools_sibling_priority_check", siblingPriorityCheck)
    .addCheckConstraint("pools_soft_cap_root_check", softCapRootCheck)
    .addCheckConstraint("pools_parent_not_self_check", parentNotSelfCheck)
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("pools_parent_idx")
    .on("pools")
    .column("parent_pool_id")
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("pool_conditions")
    .addColumn("pool_id", "uuid", notNull)
    .addColumn("dimension_id", "uuid", notNull)
    .addColumn("dimension_value_id", "uuid", notNull)
    .addPrimaryKeyConstraint("pool_conditions_pkey", ["pool_id", "dimension_id"])
    .addForeignKeyConstraint("pool_conditions_pool_fk", ["pool_id"], "pools", ["id"], cascade)
    .addForeignKeyConstraint(
      "pool_conditions_value_fk",
      ["dimension_id", "dimension_value_id"],
      "dimension_values",
      ["dimension_id", "id"],
      deferred
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("pool_conditions_value_idx")
    .on("pool_conditions")
    .column("dimension_value_id")
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("pool_layers")
    .addColumn("pool_id", "uuid", notNull)
    .addColumn("ordinal", "smallint", notNull)
    .addColumn("layer_key", "varchar(50)", notNull)
    .addColumn("window_kind", engineEnum("layer_window_kind"), notNull)
    .addColumn("period", engineEnum("layer_period"))
    .addColumn("custom_minutes", "integer")
    .addColumn("hard_cap", "bigint")
    .addColumn("cap_tolerance", "bigint")
    .addPrimaryKeyConstraint("pool_layers_pkey", ["pool_id", "ordinal"])
    .addUniqueConstraint("pool_layers_pool_layer_key_unique", ["pool_id", "layer_key"])
    .addForeignKeyConstraint("pool_layers_pool_fk", ["pool_id"], "pools", ["id"], cascade)
    .addCheckConstraint("pool_layers_cap_tolerance_check", capToleranceCheck)
    .addCheckConstraint(
      "pool_layers_caps_check",
      nonNegativeSafeCheck({ nullableColumns: ["hard_cap", "cap_tolerance"], requiredColumns: [] })
    )
    .addCheckConstraint("pool_layers_custom_minutes_check", customMinutesCheck)
    .addCheckConstraint("pool_layers_cycle_first_check", cycleFirstCheck)
    .addCheckConstraint("pool_layers_layer_key_check", optionalLayerKeyCheck)
    .addCheckConstraint("pool_layers_ordinal_check", ordinalCheck)
    .addCheckConstraint("pool_layers_period_check", periodCheck)
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("individual_pool_caps")
    .addColumn("pool_id", "uuid", notNull)
    .addColumn("layer_key", "varchar(50)", notNull)
    .addColumn("hard_cap", "bigint", notNull)
    .addColumn("cap_tolerance", "bigint")
    .addPrimaryKeyConstraint("individual_pool_caps_pkey", ["pool_id", "layer_key"])
    .addForeignKeyConstraint("individual_pool_caps_pool_fk", ["pool_id"], "pools", ["id"], cascade)
    .addCheckConstraint(
      "individual_pool_caps_caps_check",
      nonNegativeSafeCheck({ nullableColumns: ["cap_tolerance"], requiredColumns: ["hard_cap"] })
    )
    .addCheckConstraint("individual_pool_caps_layer_key_check", keyCheck("layer_key"))
    .execute();
};

export const down = async (db: Kysely<unknown>) => {
  for (const table of [
    "individual_pool_caps",
    "pool_layers",
    "pool_conditions",
    "pools",
    "limit_individual_layers",
    "grant_rule_enum_selections",
    "grant_rule_values",
    "grant_rule_conditions",
    "grant_rules",
    "plan_revision_limit_removals",
    "revision_entitlements"
  ]) {
    await db.withSchema(ENGINE_SCHEMA).schema.dropTable(table).execute();
  }
};
