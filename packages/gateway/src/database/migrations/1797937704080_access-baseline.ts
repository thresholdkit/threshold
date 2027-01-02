import type { ColumnDefinitionBuilder, ForeignKeyConstraintBuilder, Generated, Kysely } from "kysely";

import { buildCheckExpression } from "../expressions/checkExpression";
import { now, randomUuid } from "../expressions/columnTypes";
import { GATEWAY_SCHEMA } from "../gatewaySchema";

const INSTANCE_KIND = "instance";
const KEY_HASH_BYTES = 32;
const LAST_FOUR_LENGTH = 4;
const KIND_TYPE = "varchar(32)";
const PERMISSION_TYPE = "varchar(64)";
const SUBJECT_TYPE = "varchar(64)";
const SUBJECT_PATTERN = "^(key:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|user:[!-~]{1,59})$";

const permissions = ["bindings:manage", "catalog:migrate", "catalog:read", "keys:manage", "roles:manage"];

const instanceRoles: Record<string, ReadonlyArray<string>> = {
  admin: ["bindings:manage", "catalog:migrate", "catalog:read", "keys:manage"],
  migrator: ["catalog:migrate", "catalog:read"],
  viewer: ["catalog:read"]
};

type SeededTables = {
  permissions: { name: string };
  role_permissions: { permission: string; role_id: string };
  roles: { id: Generated<string>; name: string; predefined: boolean; scope_kind: string };
  scope_kinds: { name: string };
};

const notNull = (column: ColumnDefinitionBuilder) => column.notNull();
const generatedId = (column: ColumnDefinitionBuilder) => column.notNull().defaultTo(randomUuid);
const cascade = (constraint: ForeignKeyConstraintBuilder) => constraint.onDelete("cascade");
const restrict = (constraint: ForeignKeyConstraintBuilder) => constraint.onDelete("restrict");
const subjectCheck = buildCheckExpression(({ eb, literal }) => eb("subject", "~", literal(SUBJECT_PATTERN)));

const seed = async (db: Kysely<unknown>) => {
  const gateway = db.$extendTables<SeededTables>().withSchema(GATEWAY_SCHEMA);

  await gateway.insertInto("scope_kinds").values({ name: INSTANCE_KIND }).execute();
  await gateway
    .insertInto("permissions")
    .values(permissions.map((name) => ({ name })))
    .execute();

  // Returns only the roles this statement inserted, so a role that already exists keeps its own permissions.
  const inserted = await gateway
    .insertInto("roles")
    .values(Object.keys(instanceRoles).map((name) => ({ name, predefined: true, scope_kind: INSTANCE_KIND })))
    .onConflict((conflict) => conflict.doNothing())
    .returning(["id", "name"])
    .execute();
  const rolePermissions = inserted.flatMap(({ id, name }) =>
    (instanceRoles[name] ?? []).map((permission) => ({ permission, role_id: id }))
  );

  await gateway.insertInto("role_permissions").values(rolePermissions).execute();
};

export const up = async (db: Kysely<unknown>) => {
  await db.withSchema(GATEWAY_SCHEMA).schema.createSchema(GATEWAY_SCHEMA).ifNotExists().execute();

  await db
    .withSchema(GATEWAY_SCHEMA)
    .schema.createTable("scope_kinds")
    .addColumn("name", KIND_TYPE, notNull)
    .addPrimaryKeyConstraint("scope_kinds_pkey", ["name"])
    .execute();

  await db
    .withSchema(GATEWAY_SCHEMA)
    .schema.createTable("permissions")
    .addColumn("name", PERMISSION_TYPE, notNull)
    .addPrimaryKeyConstraint("permissions_pkey", ["name"])
    .execute();

  await db
    .withSchema(GATEWAY_SCHEMA)
    .schema.createTable("roles")
    .addColumn("id", "uuid", generatedId)
    .addColumn("name", "varchar(64)", notNull)
    .addColumn("scope_kind", KIND_TYPE, notNull)
    .addColumn("predefined", "boolean", (column) => column.notNull().defaultTo(false))
    .addPrimaryKeyConstraint("roles_pkey", ["id"])
    .addUniqueConstraint("roles_name_scope_kind_unique", ["name", "scope_kind"])
    .addUniqueConstraint("roles_id_scope_kind_unique", ["id", "scope_kind"])
    .addForeignKeyConstraint("roles_scope_kind_fk", ["scope_kind"], "scope_kinds", ["name"], restrict)
    .execute();

  await db
    .withSchema(GATEWAY_SCHEMA)
    .schema.createTable("role_permissions")
    .addColumn("role_id", "uuid", notNull)
    .addColumn("permission", PERMISSION_TYPE, notNull)
    .addPrimaryKeyConstraint("role_permissions_pkey", ["role_id", "permission"])
    .addForeignKeyConstraint("role_permissions_role_fk", ["role_id"], "roles", ["id"], cascade)
    .addForeignKeyConstraint("role_permissions_permission_fk", ["permission"], "permissions", ["name"], restrict)
    .execute();

  await db
    .withSchema(GATEWAY_SCHEMA)
    .schema.createTable("role_bindings")
    .addColumn("id", "uuid", generatedId)
    .addColumn("subject", SUBJECT_TYPE, notNull)
    .addColumn("role_id", "uuid", notNull)
    .addColumn("scope_kind", KIND_TYPE, notNull)
    .addColumn("scope_id", "uuid")
    .addPrimaryKeyConstraint("role_bindings_pkey", ["id"])
    .addUniqueConstraint(
      "role_bindings_subject_role_id_scope_id_unique",
      ["subject", "role_id", "scope_id"],
      (unique) => unique.nullsNotDistinct()
    )
    .addForeignKeyConstraint(
      "role_bindings_role_fk",
      ["role_id", "scope_kind"],
      "roles",
      ["id", "scope_kind"],
      restrict
    )
    .addCheckConstraint("role_bindings_subject_check", subjectCheck)
    .addCheckConstraint(
      "role_bindings_scope_id_check",
      buildCheckExpression(({ eb, literal }) =>
        eb(eb.parens("scope_kind", "=", literal(INSTANCE_KIND)), "=", eb.parens("scope_id", "is", null))
      )
    )
    .execute();
  await db
    .withSchema(GATEWAY_SCHEMA)
    .schema.createIndex("role_bindings_role_id_idx")
    .on("role_bindings")
    .column("role_id")
    .execute();

  await db
    .withSchema(GATEWAY_SCHEMA)
    .schema.createTable("keys")
    .addColumn("id", "uuid", generatedId)
    .addColumn("name", "varchar(100)", notNull)
    .addColumn("key_hash", "bytea", notNull)
    .addColumn("last_four", "varchar(4)")
    .addColumn("created_at", "timestamptz", (column) => column.notNull().defaultTo(now))
    .addColumn("expires_at", "timestamptz")
    .addColumn("revoked_at", "timestamptz")
    .addPrimaryKeyConstraint("keys_pkey", ["id"])
    .addUniqueConstraint("keys_key_hash_unique", ["key_hash"])
    .addCheckConstraint(
      "keys_key_hash_check",
      buildCheckExpression(({ eb, literal }) => eb(eb.fn("octet_length", ["key_hash"]), "=", literal(KEY_HASH_BYTES)))
    )
    .addCheckConstraint(
      "keys_last_four_check",
      buildCheckExpression(({ eb, literal }) => eb(eb.fn("char_length", ["last_four"]), "=", literal(LAST_FOUR_LENGTH)))
    )
    .execute();

  await db
    .withSchema(GATEWAY_SCHEMA)
    .schema.createTable("instance_owner")
    .addColumn("singleton", "boolean", (column) => column.notNull().defaultTo(true))
    .addColumn("subject", SUBJECT_TYPE, notNull)
    .addPrimaryKeyConstraint("instance_owner_pkey", ["singleton"])
    .addCheckConstraint(
      "instance_owner_singleton_check",
      buildCheckExpression(({ eb, literal }) => eb("singleton", "=", literal(true)))
    )
    .addCheckConstraint("instance_owner_subject_check", subjectCheck)
    .execute();

  await seed(db);
};

export const down = async (db: Kysely<unknown>) => {
  await db.withSchema(GATEWAY_SCHEMA).schema.dropSchema(GATEWAY_SCHEMA).ifExists().cascade().execute();
};
