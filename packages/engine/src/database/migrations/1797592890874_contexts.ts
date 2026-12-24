import type { ColumnDefinitionBuilder, ForeignKeyConstraintBuilder, Kysely } from "kysely";

import { ENGINE_SCHEMA } from "../engineSchema";
import { buildCheckExpression } from "../expressions/checkExpression";
import { now } from "../expressions/columnTypes";

const notNull = (column: ColumnDefinitionBuilder) => column.notNull();
const nowDefault = (column: ColumnDefinitionBuilder) => column.notNull().defaultTo(now);
const cascade = (constraint: ForeignKeyConstraintBuilder) => constraint.onDelete("cascade");
const deferred = (constraint: ForeignKeyConstraintBuilder) => constraint.deferrable().initiallyDeferred();

export const up = async (db: Kysely<unknown>) => {
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("entity_dimension_values")
    .addColumn("entity_id", "uuid", notNull)
    .addColumn("dimension_id", "uuid", notNull)
    .addColumn("dimension_value_id", "uuid", notNull)
    .addPrimaryKeyConstraint("entity_dimension_values_pkey", ["entity_id", "dimension_id"])
    .addForeignKeyConstraint("entity_dimension_values_entity_fk", ["entity_id"], "entities", ["id"], cascade)
    .addForeignKeyConstraint(
      "entity_dimension_values_value_fk",
      ["dimension_id", "dimension_value_id"],
      "dimension_values",
      ["dimension_id", "id"],
      deferred
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("entity_dimension_values_value_idx")
    .on("entity_dimension_values")
    .columns(["dimension_id", "dimension_value_id"])
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("entity_memberships")
    .addColumn("grouping_entity_id", "uuid", notNull)
    .addColumn("member_entity_id", "uuid", notNull)
    .addPrimaryKeyConstraint("entity_memberships_pkey", ["grouping_entity_id", "member_entity_id"])
    .addForeignKeyConstraint(
      "entity_memberships_grouping_entity_fk",
      ["grouping_entity_id"],
      "entities",
      ["id"],
      cascade
    )
    .addForeignKeyConstraint("entity_memberships_member_entity_fk", ["member_entity_id"], "entities", ["id"], cascade)
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("entity_memberships_member_idx")
    .on("entity_memberships")
    .column("member_entity_id")
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("context_plans")
    .addColumn("entity_id", "uuid", notNull)
    .addColumn("plan_def_id", "uuid", notNull)
    .addColumn("plan_def_revision_id", "uuid", notNull)
    .addColumn("change_sequence", "bigint", notNull)
    .addColumn("changed_at", "timestamptz", nowDefault)
    .addColumn("cycle_ends_at", "timestamptz", notNull)
    .addPrimaryKeyConstraint("context_plans_pkey", ["entity_id"])
    .addForeignKeyConstraint("context_plans_entity_fk", ["entity_id"], "entities", ["id"], cascade)
    .addForeignKeyConstraint(
      "context_plans_plan_revision_fk",
      ["plan_def_id", "plan_def_revision_id"],
      "plan_def_revisions",
      ["plan_def_id", "id"],
      deferred
    )
    .addCheckConstraint(
      "context_plans_change_sequence_check",
      buildCheckExpression(({ eb, literal }) => eb("change_sequence", ">=", literal(1)))
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("context_plans_cycle_ends_at_idx")
    .on("context_plans")
    .column("cycle_ends_at")
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("context_plans_plan_def_idx")
    .on("context_plans")
    .column("plan_def_id")
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("context_plans_plan_revision_idx")
    .on("context_plans")
    .column("plan_def_revision_id")
    .execute();

  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createTable("context_scheduled_changes")
    .addColumn("entity_id", "uuid", notNull)
    .addColumn("plan_def_id", "uuid", notNull)
    .addColumn("plan_def_revision_id", "uuid", notNull)
    .addPrimaryKeyConstraint("context_scheduled_changes_pkey", ["entity_id"])
    .addForeignKeyConstraint(
      "context_scheduled_changes_context_fk",
      ["entity_id"],
      "context_plans",
      ["entity_id"],
      cascade
    )
    .addForeignKeyConstraint(
      "context_scheduled_changes_plan_revision_fk",
      ["plan_def_id", "plan_def_revision_id"],
      "plan_def_revisions",
      ["plan_def_id", "id"],
      deferred
    )
    .execute();
  await db
    .withSchema(ENGINE_SCHEMA)
    .schema.createIndex("context_scheduled_changes_plan_revision_idx")
    .on("context_scheduled_changes")
    .column("plan_def_revision_id")
    .execute();
};

export const down = async (db: Kysely<unknown>) => {
  for (const table of ["context_scheduled_changes", "context_plans", "entity_memberships", "entity_dimension_values"]) {
    await db.withSchema(ENGINE_SCHEMA).schema.dropTable(table).execute();
  }
};
