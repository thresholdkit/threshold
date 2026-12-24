import type { ColumnDefinitionBuilder, ForeignKeyConstraintBuilder, Kysely } from "kysely";

import { ENGINE_SCHEMA } from "../engineSchema";

const notNull = (column: ColumnDefinitionBuilder) => column.notNull();
const notDeprecated = (column: ColumnDefinitionBuilder) => column.notNull().defaultTo(false);
const cascade = (constraint: ForeignKeyConstraintBuilder) => constraint.onDelete("cascade");
const deferred = (constraint: ForeignKeyConstraintBuilder) => constraint.deferrable().initiallyDeferred();

export const up = async (db: Kysely<unknown>) => {
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("catalog_version_plans")
    .addColumn("catalog_version", "integer", notNull)
    .addColumn("plan_def_id", "uuid", notNull)
    .addColumn("plan_def_revision_id", "uuid", notNull)
    .addColumn("deprecated", "boolean", notDeprecated)
    .addPrimaryKeyConstraint("catalog_version_plans_pkey", ["catalog_version", "plan_def_id"])
    .addForeignKeyConstraint(
      "catalog_version_plans_catalog_version_fk",
      ["catalog_version"],
      "catalog_versions",
      ["version"],
      cascade
    )
    .addForeignKeyConstraint(
      "catalog_version_plans_revision_fk",
      ["plan_def_id", "plan_def_revision_id"],
      "plan_def_revisions",
      ["plan_def_id", "id"],
      deferred
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("catalog_version_plans_revision_idx")
    .on("catalog_version_plans")
    .columns(["plan_def_id", "plan_def_revision_id"])
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("catalog_version_grants")
    .addColumn("catalog_version", "integer", notNull)
    .addColumn("grant_def_id", "uuid", notNull)
    .addColumn("grant_def_revision_id", "uuid", notNull)
    .addColumn("deprecated", "boolean", notDeprecated)
    .addPrimaryKeyConstraint("catalog_version_grants_pkey", ["catalog_version", "grant_def_id"])
    .addForeignKeyConstraint(
      "catalog_version_grants_catalog_version_fk",
      ["catalog_version"],
      "catalog_versions",
      ["version"],
      cascade
    )
    .addForeignKeyConstraint(
      "catalog_version_grants_revision_fk",
      ["grant_def_id", "grant_def_revision_id"],
      "grant_def_revisions",
      ["grant_def_id", "id"],
      deferred
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("catalog_version_grants_revision_idx")
    .on("catalog_version_grants")
    .columns(["grant_def_id", "grant_def_revision_id"])
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("catalog_version_limits")
    .addColumn("catalog_version", "integer", notNull)
    .addColumn("limit_def_id", "uuid", notNull)
    .addColumn("limit_def_revision_id", "uuid", notNull)
    .addColumn("deprecated", "boolean", notDeprecated)
    .addPrimaryKeyConstraint("catalog_version_limits_pkey", ["catalog_version", "limit_def_id"])
    .addForeignKeyConstraint(
      "catalog_version_limits_catalog_version_fk",
      ["catalog_version"],
      "catalog_versions",
      ["version"],
      cascade
    )
    .addForeignKeyConstraint(
      "catalog_version_limits_revision_fk",
      ["limit_def_id", "limit_def_revision_id"],
      "limit_def_revisions",
      ["limit_def_id", "id"],
      deferred
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("catalog_version_limits_revision_idx")
    .on("catalog_version_limits")
    .columns(["limit_def_id", "limit_def_revision_id"])
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("catalog_version_namespaces")
    .addColumn("catalog_version", "integer", notNull)
    .addColumn("namespace_id", "uuid", notNull)
    .addColumn("namespace_revision_id", "uuid", notNull)
    .addColumn("deprecated", "boolean", notDeprecated)
    .addPrimaryKeyConstraint("catalog_version_namespaces_pkey", ["catalog_version", "namespace_id"])
    .addForeignKeyConstraint(
      "catalog_version_namespaces_catalog_version_fk",
      ["catalog_version"],
      "catalog_versions",
      ["version"],
      cascade
    )
    .addForeignKeyConstraint(
      "catalog_version_namespaces_revision_fk",
      ["namespace_id", "namespace_revision_id"],
      "namespace_revisions",
      ["namespace_id", "id"],
      deferred
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("catalog_version_namespaces_revision_idx")
    .on("catalog_version_namespaces")
    .columns(["namespace_id", "namespace_revision_id"])
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("catalog_version_deprecated_dimensions")
    .addColumn("catalog_version", "integer", notNull)
    .addColumn("dimension_id", "uuid", notNull)
    .addPrimaryKeyConstraint("catalog_version_deprecated_dimensions_pkey", ["catalog_version", "dimension_id"])
    .addForeignKeyConstraint(
      "catalog_version_deprecated_dimensions_version_fk",
      ["catalog_version"],
      "catalog_versions",
      ["version"],
      cascade
    )
    .addForeignKeyConstraint(
      "catalog_version_deprecated_dimensions_dimension_fk",
      ["dimension_id"],
      "dimensions",
      ["id"],
      deferred
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("catalog_version_deprecated_dimensions_dimension_idx")
    .on("catalog_version_deprecated_dimensions")
    .column("dimension_id")
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("catalog_version_deprecated_values")
    .addColumn("catalog_version", "integer", notNull)
    .addColumn("dimension_id", "uuid", notNull)
    .addColumn("dimension_value_id", "uuid", notNull)
    .addPrimaryKeyConstraint("catalog_version_deprecated_values_pkey", ["catalog_version", "dimension_value_id"])
    .addForeignKeyConstraint(
      "catalog_version_deprecated_values_version_fk",
      ["catalog_version"],
      "catalog_versions",
      ["version"],
      cascade
    )
    .addForeignKeyConstraint(
      "catalog_version_deprecated_values_value_fk",
      ["dimension_id", "dimension_value_id"],
      "dimension_values",
      ["dimension_id", "id"],
      deferred
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("catalog_version_deprecated_values_value_idx")
    .on("catalog_version_deprecated_values")
    .columns(["dimension_id", "dimension_value_id"])
    .execute();
};

export const down = async (db: Kysely<unknown>) => {
  for (const table of [
    "catalog_version_deprecated_values",
    "catalog_version_deprecated_dimensions",
    "catalog_version_namespaces",
    "catalog_version_limits",
    "catalog_version_grants",
    "catalog_version_plans"
  ]) {
    await db.withSchema(ENGINE_SCHEMA).schema.dropTable(table).execute();
  }
};
