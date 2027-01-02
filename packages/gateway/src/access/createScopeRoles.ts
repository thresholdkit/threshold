import type { ReadonlyList } from "@thresholdkit/utilities";
import type { Transaction } from "kysely";

import { randomUUID } from "node:crypto";

import type { ScopeWithId } from "../structure/scopeId";

import { gatewayRows } from "../database/gatewayRows";
import { gatewayTables } from "../database/gatewayTables";

type NewScopeRole = { name: string; permissions: ReadonlyList<string>; scopeKind: string };

// For the roles an app gives every new scope, so they are stored as predefined. It checks no caller, and not whether a
// permission applies at the role's kind.
export const createScopeRoles = async ({
  roles,
  scope,
  tx
}: {
  roles: ReadonlyList<NewScopeRole>;
  scope: ScopeWithId;
  tx: Transaction<unknown>;
}) => {
  if (roles.length === 0) {
    return;
  }

  // Ids are made here, so the permissions need no lookup of the inserted roles.
  const identified = roles.map((role) => ({ ...role, id: randomUUID() }));
  const rolePermissions = identified.flatMap(({ id, permissions }) =>
    permissions.map((permission) => ({ permission, role_id: id }))
  );

  await gatewayRows.withNamed({
    db: tx,
    named: { granted_roles: identified.map(({ id }) => id), role_owners: [scope.id] },
    run: async (named) => {
      const tables = gatewayTables(named);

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

      if (rolePermissions.length > 0) {
        await tables.insertInto("role_permissions").values(rolePermissions).execute();
      }
    }
  });
};
