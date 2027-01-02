import type { Nullable, ReadonlyList } from "@thresholdkit/utilities";
// Rows of the gateway's own tables, as a fixture writes them: through the owner's login, past every rule of an action.
import type { Kysely } from "kysely";

import type { ScopeRef } from "../structure/defineStructure";

import { gatewayTables } from "../database/gatewayTables";
import { createKey } from "../identity/keyFormat";
import { createKeySubject } from "../identity/subject";
import { storedScopeIdOf } from "../structure/scopeId";

export const insertKey = async ({
  db,
  expiresAt = null,
  revokedAt = null
}: {
  db: Kysely<unknown>;
  expiresAt?: Nullable<Date>;
  revokedAt?: Nullable<Date>;
}) => {
  const { keyHash, plaintext } = createKey();
  const { id } = await gatewayTables(db)
    .insertInto("keys")
    .values({ expires_at: expiresAt, key_hash: keyHash, name: "ci", revoked_at: revokedAt })
    .returning("id")
    .executeTakeFirstOrThrow();

  return { id, plaintext, subject: createKeySubject(id) };
};

// A role of the instance has no owner.
export const insertRole = async ({
  db,
  name,
  owner = null,
  permissions = [],
  scopeKind
}: {
  db: Kysely<unknown>;
  name: string;
  owner?: Nullable<Extract<ScopeRef, { id: string }>>;
  permissions?: ReadonlyList<string>;
  scopeKind: string;
}) => {
  const tables = gatewayTables(db);
  const { id } = await tables
    .insertInto("roles")
    .values({ name, owner_scope_id: owner?.id ?? null, owner_scope_kind: owner?.kind ?? null, scope_kind: scopeKind })
    .returning("id")
    .executeTakeFirstOrThrow();

  if (permissions.length > 0) {
    await tables
      .insertInto("role_permissions")
      .values(permissions.map((permission) => ({ permission, role_id: id })))
      .execute();
  }

  return id;
};

export const bindRole = async ({
  db,
  roleId,
  scope,
  subject
}: {
  db: Kysely<unknown>;
  roleId: string;
  scope: ScopeRef;
  subject: string;
}) => {
  const { id } = await gatewayTables(db)
    .insertInto("role_bindings")
    .values({ role_id: roleId, scope_id: storedScopeIdOf(scope), scope_kind: scope.kind, subject })
    .returning("id")
    .executeTakeFirstOrThrow();

  return id;
};

// One of the instance roles that the migrations create.
export const instanceRoleId = async ({ db, name }: { db: Kysely<unknown>; name: string }) => {
  const { id } = await gatewayTables(db)
    .selectFrom("roles")
    .select("id")
    .where("name", "=", name)
    .where("scope_kind", "=", "instance")
    .executeTakeFirstOrThrow();

  return id;
};

export const revokedAtOf = async ({ db, id }: { db: Kysely<unknown>; id: string }) => {
  const { revokedAt } = await gatewayTables(db)
    .selectFrom("keys")
    .select("revoked_at as revokedAt")
    .where("id", "=", id)
    .executeTakeFirstOrThrow();

  return revokedAt;
};
