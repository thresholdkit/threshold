import type { Transaction } from "kysely";

import { randomUUID } from "node:crypto";

import type { ScopeWithId } from "../structure/scopeId";

import { gatewayTables } from "../database/gatewayTables";

type NewScopeRole = { name: string; permissions: readonly string[]; scopeKind: string };

// For the roles an app gives every new scope, so they are stored as predefined. It checks no caller, and not whether a
// permission applies at the role's kind.
export const createScopeRoles = async ({
  roles,
  scope,
  tx
}: {
  roles: readonly NewScopeRole[];
  scope: ScopeWithId;
  tx: Transaction<unknown>;
}) => {
  if (roles.length === 0) {
    return;
  }

  const tables = gatewayTables(tx);
  // Ids are made here, so the permissions need no lookup of the inserted roles.
  const identified = roles.map((role) => ({ ...role, id: randomUUID() }));

  await tables
    .insertInto("roles")
    .values(
      identified.map(({ id, name, scopeKind }) => ({
        id,
        name,
        owner_scope_id: scope.id,
        owner_scope_kind: scope.kind,
        predefined: true,
        scope_kind: scopeKind
      }))
    )
    .execute();

  const rolePermissions = identified.flatMap(({ id, permissions }) =>
    permissions.map((permission) => ({ permission, role_id: id }))
  );

  if (rolePermissions.length > 0) {
    await tables.insertInto("role_permissions").values(rolePermissions).execute();
  }
};
