import type { ExpressionBuilder, Kysely, Transaction } from "kysely";

import { getErrorConstraint } from "@thresholdkit/engine";
import { anyOf } from "@thresholdkit/postgres";
import { type Nullable, nook, ok, type ReadonlyList } from "@thresholdkit/utilities";

import type { GatewayDB } from "../database/gatewayDb";
import type { ScopeWithId } from "../structure/scopeId";

import { ownerScope } from "../database/expressions/ownerScope";
import { gatewayRows } from "../database/gatewayRows";
import { gatewayTables } from "../database/gatewayTables";
import { array } from "../identity/expressions/array";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { accessErrors } from "./accessErrors";

// The foreign key between a binding and its role: it keeps a bound role, and refuses a binding to a deleted one.
export const BOUND_ROLE_CONSTRAINT = "role_bindings_role_fk";

// Owned by exactly this scope. A null scope matches the roles without an owner: a check constraint makes the kind
// null exactly when the id is, and the kind leads the unique index.
const isOwnedBy = (scope: Nullable<ScopeWithId>) => (eb: ExpressionBuilder<GatewayDB, "roles">) =>
  scope === null
    ? eb("roles.owner_scope_kind", "is", null)
    : eb.and([eb("roles.owner_scope_kind", "=", scope.kind), eb("roles.owner_scope_id", "=", scope.id)]);

// The roles without an owner and those that one of `scopes` owns. Any other role answers like a missing one.
export const isUnownedOrOwnedBy = (scopes: readonly ScopeWithId[]) => (eb: ExpressionBuilder<GatewayDB, "roles">) =>
  eb.or([null, ...scopes].map((scope) => isOwnedBy(scope)(eb)));

// The lists that open the roles without an owner and those that one of `scopes` owns.
export const namedRolesOf = (scopes: readonly ScopeWithId[]) =>
  ({ role_owners: scopes.map(({ id }) => id), shared_roles: true }) as const;

// The list that opens the roles of exactly this owner.
const namedRolesOwnedBy = (owner: Nullable<ScopeWithId>) =>
  owner === null ? ({ shared_roles: true } as const) : { role_owners: [owner.id] };

export const insertRole = async ({
  name,
  owner,
  permissions,
  scopeKind,
  tx
}: {
  name: string;
  owner: Nullable<ScopeWithId>;
  permissions: ReadonlyList<string>;
  scopeKind: string;
  tx: Transaction<unknown>;
}) => {
  const inserted = await gatewayRows.withNamed({
    db: tx,
    named: namedRolesOwnedBy(owner),
    run: (named) =>
      gatewayTables(named)
        .insertInto("roles")
        .values({
          name,
          owner_scope_id: owner?.id ?? null,
          owner_scope_kind: owner?.kind ?? null,
          scope_kind: scopeKind
        })
        .onConflict((conflict) =>
          conflict.constraint("roles_owner_scope_kind_owner_scope_id_scope_kind_name_unique").doNothing()
        )
        .returning("id")
        .executeTakeFirst()
  });

  if (inserted === undefined) {
    return nook({ code: accessErrors.conflict.code });
  }

  if (permissions.length > 0) {
    await gatewayRows.withNamed({
      db: tx,
      named: { granted_roles: [inserted.id] },
      run: (named) =>
        gatewayTables(named)
          .insertInto("role_permissions")
          .values(permissions.map((permission) => ({ permission, role_id: inserted.id })))
          .execute()
    });
  }

  return ok({ id: inserted.id });
};

// Deletes the role only if `owner` owns it, so another scope's role answers like a missing one.
export const deleteRole = async ({
  owner,
  roleId,
  tx
}: {
  owner: Nullable<ScopeWithId>;
  roleId: string;
  tx: Transaction<unknown>;
}) => {
  try {
    const deleted = await gatewayRows.withNamed({
      db: tx,
      named: namedRolesOwnedBy(owner),
      run: (named) =>
        gatewayTables(named)
          .deleteFrom("roles")
          .where("id", "=", roleId)
          .where(isOwnedBy(owner))
          .returning("id")
          .executeTakeFirst()
    });

    return deleted === undefined ? nook({ code: accessErrors.roleNotFound.code }) : ok();
  } catch (error) {
    if (getErrorConstraint(error) === BOUND_ROLE_CONSTRAINT) {
      return nook({ code: accessErrors.roleInUse.code });
    }

    throw error;
  }
};

// The roles without an owner and those that `ownerScopes` own, of the given kinds.
export const listRoles = async ({
  db,
  ownerScopes,
  scopeKinds,
  withInstanceRoles
}: {
  db: Kysely<unknown>;
  ownerScopes: ReadonlyList<ScopeWithId>;
  scopeKinds: ReadonlyList<string>;
  withInstanceRoles: boolean;
}) =>
  gatewayRows.readNamed({
    db,
    named: namedRolesOf(ownerScopes),
    query: (named) =>
      gatewayRows.nameFound({
        as: "role",
        db: named,
        found: gatewayTables(named)
          .selectFrom("roles")
          .select((eb) => [
            "roles.id",
            "roles.name",
            ownerScope(eb).as("ownerScope"),
            "roles.predefined",
            "roles.scope_kind as scopeKind"
          ])
          .where("roles.scope_kind", "=", anyOf(scopeKinds))
          .$if(!withInstanceRoles, (query) => query.where("roles.scope_kind", "<>", INSTANCE_KIND))
          .where(isUnownedOrOwnedBy(ownerScopes)),
        named: { granted_roles: "id" },
        read: (found) =>
          gatewayTables(named)
            .selectFrom(found.as("role"))
            .select((eb) => [
              "role.id",
              "role.name",
              "role.ownerScope",
              "role.predefined",
              "role.scopeKind",
              array(
                eb
                  .selectFrom("role_permissions")
                  .select("role_permissions.permission")
                  .whereRef("role_permissions.role_id", "=", "role.id")
                  .orderBy("role_permissions.permission")
              ).as("permissions")
            ])
            .orderBy("role.scopeKind")
            .orderBy("role.name")
            .orderBy("role.id")
      })
  });
