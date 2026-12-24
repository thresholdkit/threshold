import type { Kysely } from "kysely";

import { buildCheckExpression } from "../expressions/checkExpression";
import { GATEWAY_SCHEMA } from "../gatewaySchema";

const INSTANCE_KIND = "instance";

export const up = async (db: Kysely<unknown>) => {
  const gateway = db.withSchema(GATEWAY_SCHEMA);

  // The bindings index comes first here and in down, so both take the two table locks in the same order.
  await gateway.schema.createIndex("role_bindings_scope_id_idx").on("role_bindings").column("scope_id").execute();

  await gateway.schema.alterTable("roles").addColumn("owner_scope_id", "uuid").execute();
  await gateway.schema
    .alterTable("roles")
    .addCheckConstraint(
      "roles_owner_scope_id_check",
      buildCheckExpression(({ eb, literal }) =>
        eb.or([eb("scope_kind", "<>", literal(INSTANCE_KIND)), eb("owner_scope_id", "is", null)])
      )
    )
    .execute();
  // Nulls are not distinct, so roles without an owner keep unique names within their kind.
  await gateway.schema
    .alterTable("roles")
    .addUniqueConstraint(
      "roles_owner_scope_id_scope_kind_name_unique",
      ["owner_scope_id", "scope_kind", "name"],
      (unique) => unique.nullsNotDistinct()
    )
    .execute();
  await gateway.schema.alterTable("roles").dropConstraint("roles_name_scope_kind_unique").execute();
};

export const down = async (db: Kysely<unknown>) => {
  const gateway = db.withSchema(GATEWAY_SCHEMA);

  await gateway.schema.dropIndex("role_bindings_scope_id_idx").execute();

  // Fails while a role has an owner: without the column it would become a role that every scope can use.
  await gateway.schema
    .alterTable("roles")
    .addCheckConstraint(
      "roles_unowned_check",
      buildCheckExpression(({ eb }) => eb("owner_scope_id", "is", null))
    )
    .execute();
  await gateway.schema
    .alterTable("roles")
    .addUniqueConstraint("roles_name_scope_kind_unique", ["name", "scope_kind"])
    .execute();
  await gateway.schema.alterTable("roles").dropConstraint("roles_owner_scope_id_scope_kind_name_unique").execute();
  await gateway.schema.alterTable("roles").dropConstraint("roles_owner_scope_id_check").execute();
  // Takes roles_unowned_check with it.
  await gateway.schema.alterTable("roles").dropColumn("owner_scope_id").execute();
};
