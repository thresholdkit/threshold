import type { ColumnDefinitionBuilder, ForeignKeyConstraintBuilder, Kysely } from "kysely";

import { ENGINE_SCHEMA } from "../engineSchema";
import { buildCheckExpression } from "../expressions/checkExpression";
import { engineEnum, engineEnums, grantTypeValues } from "../expressions/columnTypes";

const MAXIMUM_SAFE_INTEGER = 9_007_199_254_740_991;

const notNull = (column: ColumnDefinitionBuilder) => column.notNull();
const cascade = (constraint: ForeignKeyConstraintBuilder) => constraint.onDelete("cascade");
const restrict = (constraint: ForeignKeyConstraintBuilder) => constraint.onDelete("restrict");

const INTEGER_BOUNDS = { max: "number_integer_max", min: "number_integer_min" };
const DECIMAL_BOUNDS = { max: "number_decimal_max", min: "number_decimal_min" };

const numberFieldsCheck = buildCheckExpression(({ eb, literal }) => {
  const onlyFor = ({ bounds, type }: { bounds: typeof INTEGER_BOUNDS; type: string }) =>
    eb.or([eb("grant_type", "=", literal(type)), eb.and([eb(bounds.min, "is", null), eb(bounds.max, "is", null)])]);
  const ordered = ({ max, min }: typeof INTEGER_BOUNDS) =>
    eb.or([eb(min, "is", null), eb(max, "is", null), eb(min, "<=", eb.ref(max))]);

  return eb.and([
    onlyFor({ bounds: INTEGER_BOUNDS, type: "integer" }),
    onlyFor({ bounds: DECIMAL_BOUNDS, type: "decimal" }),
    ordered(INTEGER_BOUNDS),
    ordered(DECIMAL_BOUNDS)
  ]);
});

// grant_type is NOT NULL, so no comparison is ever NULL. An enum set leaves all four columns empty.
const valueKindCheck = buildCheckExpression(({ eb, literal }) => {
  const filledOnlyFor = ({ column, type }: { column: string; type: string }) => {
    const filled = eb.parens(eb(column, "is not", null));
    const ofType = eb.parens(eb("grant_type", "=", literal(type)));

    return eb(filled, "=", ofType);
  };

  return eb.and([
    filledOnlyFor({ column: "boolean_value", type: "boolean" }),
    filledOnlyFor({ column: "number_integer_value", type: "integer" }),
    filledOnlyFor({ column: "number_decimal_value", type: "decimal" }),
    filledOnlyFor({ column: "enum_option_id", type: "enum" })
  ]);
});

const enumSetCheck = buildCheckExpression(({ eb, literal }) => eb("grant_type", "=", literal("enumSet")));

const decimalFiniteCheck = buildCheckExpression(({ eb, literal }) => {
  const aboveMinimum = eb("number_decimal_value", ">", literal("-Infinity"));
  const belowMaximum = eb("number_decimal_value", "<", literal("Infinity"));

  return eb.or([eb("number_decimal_value", "is", null), eb.and([aboveMinimum, belowMaximum])]);
});

const integerSafeRangeCheck = buildCheckExpression(({ eb, literal }) => {
  const atLeastMinimum = eb("number_integer_value", ">=", literal(-MAXIMUM_SAFE_INTEGER));
  const atMostMaximum = eb("number_integer_value", "<=", literal(MAXIMUM_SAFE_INTEGER));

  return eb.or([eb("number_integer_value", "is", null), eb.and([atLeastMinimum, atMostMaximum])]);
});

export const up = async (db: Kysely<unknown>) => {
  const { schema } = db.withSchema(ENGINE_SCHEMA);

  await schema
    .createType("grant_type")
    .asEnum([...grantTypeValues])
    .execute();

  // First step. NOT NULL without a default: refuses to run when grant definitions exist, instead of guessing their kind.
  await schema
    .alterTable("grant_defs")
    .dropColumn("type")
    .addColumn("type", engineEnum("grant_type"), notNull)
    .execute();
  await schema.alterTable("grant_defs").addUniqueConstraint("grant_defs_id_type_unique", ["id", "type"]).execute();

  await schema.dropTable("grant_rule_enum_selections").execute();
  await schema.dropTable("grant_rule_values").execute();

  // Dropping a column also drops every constraint and index that uses it.
  await schema
    .alterTable("revision_entitlements")
    .dropColumn("grant_def_id")
    .dropColumn("grant_def_revision_id")
    .alterColumn("limit_def_id", (column) => column.setNotNull())
    .alterColumn("limit_def_revision_id", (column) => column.setNotNull())
    .execute();
  await schema
    .alterTable("revision_entitlements")
    .dropConstraint("revision_entitlements_id_plan_def_revision_id_unique")
    .execute();

  await schema.alterTable("grant_def_revisions").dropConstraint("grant_def_revisions_grant_def_fk").execute();
  await schema
    .alterTable("grant_def_revisions")
    .dropColumn("number_value_type")
    .addColumn("grant_type", engineEnum("grant_type"), notNull)
    .execute();
  await schema
    .alterTable("grant_def_revisions")
    .addForeignKeyConstraint(
      "grant_def_revisions_grant_def_fk",
      ["grant_def_id", "grant_type"],
      "grant_defs",
      ["id", "type"],
      cascade
    )
    .execute();
  await schema
    .alterTable("grant_def_revisions")
    .addUniqueConstraint("grant_def_revisions_grant_def_id_id_grant_type_unique", ["grant_def_id", "id", "grant_type"])
    .execute();
  await schema
    .alterTable("grant_def_revisions")
    .addCheckConstraint("grant_def_revisions_number_fields_check", numberFieldsCheck)
    .execute();
  await schema.dropType("grant_def_type").execute();
  await schema.dropType("number_value_type").execute();

  await schema
    .createTable("plan_revision_grants")
    .addColumn("plan_def_revision_id", "uuid", notNull)
    .addColumn("grant_def_id", "uuid", notNull)
    .addColumn("grant_def_revision_id", "uuid", notNull)
    .addColumn("grant_type", engineEnum("grant_type"), notNull)
    .addPrimaryKeyConstraint("plan_revision_grants_pkey", ["plan_def_revision_id", "grant_def_id"])
    .addUniqueConstraint("plan_revision_grants_value_target_unique", [
      "plan_def_revision_id",
      "grant_def_id",
      "grant_def_revision_id",
      "grant_type"
    ])
    .addForeignKeyConstraint(
      "plan_revision_grants_plan_revision_fk",
      ["plan_def_revision_id"],
      "plan_def_revisions",
      ["id"],
      cascade
    )
    .addForeignKeyConstraint(
      "plan_revision_grants_grant_revision_fk",
      ["grant_def_id", "grant_def_revision_id", "grant_type"],
      "grant_def_revisions",
      ["grant_def_id", "id", "grant_type"],
      restrict
    )
    .execute();
  await schema
    .createIndex("plan_revision_grants_grant_revision_idx")
    .on("plan_revision_grants")
    .columns(["grant_def_id", "grant_def_revision_id"])
    .execute();

  await schema
    .createTable("grant_rule_values")
    .addColumn("grant_rule_id", "uuid", notNull)
    .addColumn("plan_def_revision_id", "uuid", notNull)
    .addColumn("grant_def_id", "uuid", notNull)
    .addColumn("grant_def_revision_id", "uuid", notNull)
    .addColumn("grant_type", engineEnum("grant_type"), notNull)
    .addColumn("boolean_value", "boolean")
    .addColumn("number_integer_value", "bigint")
    .addColumn("number_decimal_value", "numeric(78, 2)")
    .addColumn("enum_option_id", "uuid")
    .addPrimaryKeyConstraint("grant_rule_values_pkey", ["grant_rule_id", "grant_def_id"])
    .addUniqueConstraint("grant_rule_values_selection_target_unique", [
      "grant_rule_id",
      "grant_def_id",
      "grant_def_revision_id",
      "grant_type"
    ])
    .addForeignKeyConstraint(
      "grant_rule_values_rule_plan_revision_fk",
      ["grant_rule_id", "plan_def_revision_id"],
      "grant_rules",
      ["id", "plan_def_revision_id"],
      cascade
    )
    .addForeignKeyConstraint(
      "grant_rule_values_plan_grant_fk",
      ["plan_def_revision_id", "grant_def_id", "grant_def_revision_id", "grant_type"],
      "plan_revision_grants",
      ["plan_def_revision_id", "grant_def_id", "grant_def_revision_id", "grant_type"],
      cascade
    )
    .addForeignKeyConstraint(
      "grant_rule_values_option_fk",
      ["grant_def_revision_id", "enum_option_id"],
      "grant_def_enum_values",
      ["grant_def_revision_id", "id"],
      restrict
    )
    .addCheckConstraint("grant_rule_values_kind_check", valueKindCheck)
    .addCheckConstraint("grant_rule_values_decimal_finite_check", decimalFiniteCheck)
    .addCheckConstraint("grant_rule_values_integer_safe_range_check", integerSafeRangeCheck)
    .execute();
  await schema
    .createIndex("grant_rule_values_plan_grant_idx")
    .on("grant_rule_values")
    .columns(["plan_def_revision_id", "grant_def_id"])
    .execute();
  await schema
    .createIndex("grant_rule_values_option_idx")
    .on("grant_rule_values")
    .columns(["grant_def_revision_id", "enum_option_id"])
    .execute();

  await schema
    .createTable("grant_rule_enum_selections")
    .addColumn("grant_rule_id", "uuid", notNull)
    .addColumn("grant_def_id", "uuid", notNull)
    .addColumn("grant_def_revision_id", "uuid", notNull)
    .addColumn("grant_type", engineEnum("grant_type"), notNull)
    .addColumn("option_id", "uuid", notNull)
    .addPrimaryKeyConstraint("grant_rule_enum_selections_pkey", ["grant_rule_id", "grant_def_id", "option_id"])
    .addForeignKeyConstraint(
      "grant_rule_enum_selections_value_fk",
      ["grant_rule_id", "grant_def_id", "grant_def_revision_id", "grant_type"],
      "grant_rule_values",
      ["grant_rule_id", "grant_def_id", "grant_def_revision_id", "grant_type"],
      cascade
    )
    .addForeignKeyConstraint(
      "grant_rule_enum_selections_option_fk",
      ["grant_def_revision_id", "option_id"],
      "grant_def_enum_values",
      ["grant_def_revision_id", "id"],
      restrict
    )
    .addCheckConstraint("grant_rule_enum_selections_type_check", enumSetCheck)
    .execute();
  await schema
    .createIndex("grant_rule_enum_selections_option_idx")
    .on("grant_rule_enum_selections")
    .columns(["grant_def_revision_id", "option_id"])
    .execute();
};

const previousNumberFieldsCheck = buildCheckExpression(({ eb, literal }) => {
  const nullColumns = (columns: string[]) => columns.map((column) => eb(column, "is", null));
  const orderedOrOpen = ({ max, min }: { max: string; min: string }) =>
    eb.or([eb(min, "is", null), eb(max, "is", null), eb(min, "<=", eb.ref(max))]);
  const valueTypeIs = (valueType: string) =>
    eb(eb.cast("number_value_type", "text"), "is not distinct from", literal(valueType));
  const integerBounds = ["number_integer_min", "number_integer_max"];
  const decimalBounds = ["number_decimal_min", "number_decimal_max"];

  return eb.or([
    eb.and([eb("number_value_type", "is", null), ...nullColumns([...integerBounds, ...decimalBounds])]),
    eb.and([valueTypeIs("integer"), ...nullColumns(decimalBounds), orderedOrOpen(INTEGER_BOUNDS)]),
    eb.and([valueTypeIs("decimal"), ...nullColumns(integerBounds), orderedOrOpen(DECIMAL_BOUNDS)])
  ]);
});

const previousSourceCheck = buildCheckExpression(({ eb }) =>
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

const previousScalarCheck = buildCheckExpression(({ eb, literal }) => {
  const columns = ["boolean_value", "number_integer_value", "number_decimal_value"].map((column) => eb.ref(column));

  return eb(eb.fn("num_nonnulls", columns), "<=", literal(1));
});

export const down = async (db: Kysely<unknown>) => {
  const { schema } = db.withSchema(ENGINE_SCHEMA);

  for (const name of ["grant_def_type", "number_value_type"] as const) {
    await schema
      .createType(name)
      .asEnum([...engineEnums[name]])
      .execute();
  }

  // The revision foreign key uses grant_defs.type, so it must go before that column is dropped.
  await schema.alterTable("grant_def_revisions").dropConstraint("grant_def_revisions_grant_def_fk").execute();

  // Runs before any table is dropped. NOT NULL refuses while grant definitions exist, so a refusal drops nothing.
  await schema
    .alterTable("grant_defs")
    .dropColumn("type")
    .addColumn("type", engineEnum("grant_def_type"), notNull)
    .execute();

  await schema.dropTable("grant_rule_enum_selections").execute();
  await schema.dropTable("grant_rule_values").execute();
  await schema.dropTable("plan_revision_grants").execute();

  await schema
    .alterTable("revision_entitlements")
    .alterColumn("limit_def_id", (column) => column.dropNotNull())
    .alterColumn("limit_def_revision_id", (column) => column.dropNotNull())
    .addColumn("grant_def_id", "uuid")
    .addColumn("grant_def_revision_id", "uuid")
    .execute();
  for (const { columns, name } of [
    {
      columns: ["plan_def_revision_id", "grant_def_id"],
      name: "revision_entitlements_plan_def_revision_id_grant_def_id_unique"
    },
    { columns: ["id", "plan_def_revision_id"], name: "revision_entitlements_id_plan_def_revision_id_unique" },
    { columns: ["id", "grant_def_revision_id"], name: "revision_entitlements_id_grant_def_revision_id_unique" }
  ]) {
    await schema.alterTable("revision_entitlements").addUniqueConstraint(name, columns).execute();
  }
  await schema
    .alterTable("revision_entitlements")
    .addForeignKeyConstraint(
      "revision_entitlements_grant_revision_fk",
      ["grant_def_id", "grant_def_revision_id"],
      "grant_def_revisions",
      ["grant_def_id", "id"],
      restrict
    )
    .execute();
  await schema
    .createIndex("revision_entitlements_grant_revision_idx")
    .on("revision_entitlements")
    .columns(["grant_def_id", "grant_def_revision_id"])
    .execute();
  await schema
    .alterTable("revision_entitlements")
    .addCheckConstraint("revision_entitlements_source_check", previousSourceCheck)
    .execute();

  await schema
    .createTable("grant_rule_values")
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
    .addCheckConstraint("grant_rule_values_scalar_check", previousScalarCheck)
    .addCheckConstraint("grant_rule_values_integer_safe_range_check", integerSafeRangeCheck)
    .execute();
  await schema
    .createIndex("grant_rule_values_entitlement_idx")
    .on("grant_rule_values")
    .column("entitlement_id")
    .execute();

  await schema
    .createTable("grant_rule_enum_selections")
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
  await schema
    .createIndex("grant_rule_enum_selections_option_idx")
    .on("grant_rule_enum_selections")
    .columns(["grant_def_revision_id", "option_id"])
    .execute();

  await schema
    .alterTable("grant_def_revisions")
    .dropColumn("grant_type")
    .addColumn("number_value_type", engineEnum("number_value_type"))
    .execute();
  await schema
    .alterTable("grant_def_revisions")
    .addForeignKeyConstraint("grant_def_revisions_grant_def_fk", ["grant_def_id"], "grant_defs", ["id"], cascade)
    .execute();
  await schema
    .alterTable("grant_def_revisions")
    .addCheckConstraint("grant_def_revisions_number_fields_check", previousNumberFieldsCheck)
    .execute();
  await schema.dropType("grant_type").execute();
};
