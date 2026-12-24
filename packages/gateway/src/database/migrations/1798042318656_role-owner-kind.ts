import type { Kysely } from "kysely";

import { buildCheckExpression } from "../expressions/checkExpression";
import { GATEWAY_SCHEMA } from "../gatewaySchema";

const INSTANCE_KIND = "instance";

export const up = async (db: Kysely<unknown>) => {
  const gateway = db.withSchema(GATEWAY_SCHEMA);

  await gateway.schema.alterTable("roles").addColumn("owner_scope_kind", "varchar(32)").execute();
  await gateway.schema
    .alterTable("roles")
    .addForeignKeyConstraint("roles_owner_scope_kind_fk", ["owner_scope_kind"], "scope_kinds", ["name"], (constraint) =>
      constraint.onDelete("restrict")
    )
    .execute();
  // Fails while a role has an owner: its kind is not known, and guessing it could give the role to another scope.
  await gateway.schema
    .alterTable("roles")
    .addCheckConstraint(
      "roles_owner_scope_kind_owner_scope_id_check",
      buildCheckExpression(({ eb }) =>
        eb(eb.parens("owner_scope_kind", "is", null), "=", eb.parens("owner_scope_id", "is", null))
      )
    )
    .execute();
  await gateway.schema
    .alterTable("roles")
    .addCheckConstraint(
      "roles_owner_scope_kind_check",
      buildCheckExpression(({ eb, literal }) => eb("owner_scope_kind", "<>", literal(INSTANCE_KIND)))
    )
    .execute();
  await gateway.schema
    .alterTable("roles")
    .addUniqueConstraint(
      "roles_owner_scope_kind_owner_scope_id_scope_kind_name_unique",
      ["owner_scope_kind", "owner_scope_id", "scope_kind", "name"],
      (unique) => unique.nullsNotDistinct()
    )
    .execute();
  await gateway.schema.alterTable("roles").dropConstraint("roles_owner_scope_id_scope_kind_name_unique").execute();
};

export const down = async (db: Kysely<unknown>) => {
  const gateway = db.withSchema(GATEWAY_SCHEMA);

  // Fails while a role has an owner: without the kind, scopes that share an id would share their roles.
  await gateway.schema
    .alterTable("roles")
    .addCheckConstraint(
      "roles_owner_kind_unused_check",
      buildCheckExpression(({ eb }) => eb("owner_scope_kind", "is", null))
    )
    .execute();
  await gateway.schema
    .alterTable("roles")
    .addUniqueConstraint(
      "roles_owner_scope_id_scope_kind_name_unique",
      ["owner_scope_id", "scope_kind", "name"],
      (unique) => unique.nullsNotDistinct()
    )
    .execute();
  await gateway.schema
    .alterTable("roles")
    .dropConstraint("roles_owner_scope_kind_owner_scope_id_scope_kind_name_unique")
    .execute();
  await gateway.schema.alterTable("roles").dropConstraint("roles_owner_scope_kind_check").execute();
  await gateway.schema.alterTable("roles").dropConstraint("roles_owner_scope_kind_owner_scope_id_check").execute();
  await gateway.schema.alterTable("roles").dropConstraint("roles_owner_scope_kind_fk").execute();
  // Takes roles_owner_kind_unused_check with it.
  await gateway.schema.alterTable("roles").dropColumn("owner_scope_kind").execute();
};
