import type { ExpressionBuilder, Kysely, Transaction } from "kysely";

import { getErrorConstraint } from "@thresholdkit/engine";
import { nook, ok, type ReadonlyList } from "@thresholdkit/utilities";

import type { GatewayDB } from "../database/gatewayDb";
import type { Subject } from "../identity/subject";
import type { ScopeRef } from "../structure/defineStructure";

import { gatewayRows } from "../database/gatewayRows";
import { gatewayTables } from "../database/gatewayTables";
import { array } from "../identity/expressions/array";
import { type ScopeWithId, storedScopeIdOf } from "../structure/scopeId";
import { accessErrors } from "./accessErrors";
import { BOUND_ROLE_CONSTRAINT, isUnownedOrOwnedBy, namedRolesOf } from "./roleStore";

// Bound at exactly this scope. `is` and `=`, so the index on the scope id is used.
export const isAt = (scope: ScopeRef) => (eb: ExpressionBuilder<GatewayDB, "role_bindings">) => {
  const scopeId = storedScopeIdOf(scope);

  return eb.and([
    eb("role_bindings.scope_kind", "=", scope.kind),
    scopeId === null ? eb("role_bindings.scope_id", "is", null) : eb("role_bindings.scope_id", "=", scopeId)
  ]);
};

// The list that opens the bindings at exactly this scope.
export const namedBindingsAt = (scope: ScopeRef) => {
  const scopeId = storedScopeIdOf(scope);

  return scopeId === null ? ({ binding_instance: true } as const) : { binding_scopes: [scopeId] };
};

// A role without an owner, or owned by a scope in the chain. Any other role answers like a missing one.
export const readGrantableRole = async ({
  ownerScopes,
  roleId,
  tx
}: {
  ownerScopes: ReadonlyList<ScopeWithId>;
  roleId: string;
  tx: Transaction<unknown>;
}) => {
  // Never the requested id as a list: it would open a role of another scope.
  const [role] = await gatewayRows.readNamed({
    db: tx,
    named: namedRolesOf(ownerScopes),
    query: (db) =>
      gatewayRows.nameFound({
        as: "role",
        db,
        found: gatewayTables(db)
          .selectFrom("roles")
          .select(["roles.id", "roles.scope_kind as scopeKind"])
          .where("roles.id", "=", roleId)
          .where(isUnownedOrOwnedBy(ownerScopes)),
        named: { granted_roles: "id" },
        read: (found) =>
          gatewayTables(db)
            .selectFrom(found.as("role"))
            .select((eb) => [
              "role.scopeKind",
              array(
                eb
                  .selectFrom("role_permissions")
                  .select("role_permissions.permission")
                  .whereRef("role_permissions.role_id", "=", "role.id")
              ).as("permissions")
            ])
      })
  });

  return role;
};

export const insertBinding = async ({
  roleId,
  scope,
  subject,
  tx
}: {
  roleId: string;
  scope: ScopeRef;
  subject: Subject;
  tx: Transaction<unknown>;
}) => {
  try {
    const inserted = await gatewayRows.withNamed({
      db: tx,
      named: namedBindingsAt(scope),
      run: (named) =>
        gatewayTables(named)
          .insertInto("role_bindings")
          .values({ role_id: roleId, scope_id: storedScopeIdOf(scope), scope_kind: scope.kind, subject })
          .onConflict((conflict) => conflict.constraint("role_bindings_subject_role_id_scope_id_unique").doNothing())
          .returning("id")
          .executeTakeFirst()
    });

    return inserted === undefined ? nook({ code: accessErrors.conflict.code }) : ok({ id: inserted.id });
  } catch (error) {
    // The role was deleted after it was read.
    if (getErrorConstraint(error) === BOUND_ROLE_CONSTRAINT) {
      return nook({ code: accessErrors.roleNotFound.code });
    }

    throw error;
  }
};

// The permissions of the role that a binding at the scope names, so a binding elsewhere answers like a missing one.
export const readBoundRole = async ({
  bindingId,
  scope,
  tx
}: {
  bindingId: string;
  scope: ScopeRef;
  tx: Transaction<unknown>;
}) => {
  const [role] = await gatewayRows.readNamed({
    db: tx,
    named: namedBindingsAt(scope),
    query: (db) =>
      gatewayRows.nameFound({
        as: "binding",
        db,
        found: gatewayTables(db)
          .selectFrom("role_bindings")
          .select("role_bindings.role_id as roleId")
          .where("role_bindings.id", "=", bindingId)
          .where(isAt(scope)),
        named: { granted_roles: "roleId" },
        read: (binding) =>
          gatewayTables(db)
            .selectFrom(binding.as("binding"))
            .select((eb) =>
              array(
                eb
                  .selectFrom("role_permissions")
                  .select("role_permissions.permission")
                  .whereRef("role_permissions.role_id", "=", "binding.roleId")
              ).as("permissions")
            )
      })
  });

  return role;
};

export const deleteBinding = async ({
  bindingId,
  scope,
  tx
}: {
  bindingId: string;
  scope: ScopeRef;
  tx: Transaction<unknown>;
}) => {
  const deleted = await gatewayRows.withNamed({
    db: tx,
    named: namedBindingsAt(scope),
    run: (named) =>
      gatewayTables(named)
        .deleteFrom("role_bindings")
        .where("role_bindings.id", "=", bindingId)
        .where(isAt(scope))
        .returning("id")
        .executeTakeFirst()
  });

  // Another request removed it after it was read.
  return deleted === undefined ? nook({ code: accessErrors.bindingNotFound.code }) : ok();
};

export const hasBindingAt = async ({
  db,
  scope,
  subject
}: {
  db: Kysely<unknown>;
  scope: ScopeRef;
  subject: Subject;
}) => {
  const bindings = await gatewayRows.readNamed({
    db,
    named: { binding_subjects: [subject] },
    query: (named) =>
      gatewayTables(named)
        .selectFrom("role_bindings")
        .select("id")
        .where("subject", "=", subject)
        .where(isAt(scope))
        .limit(1)
  });

  return bindings.length > 0;
};

export const listBindings = async ({ db, scope }: { db: Kysely<unknown>; scope: ScopeRef }) =>
  gatewayRows.readNamed({
    db,
    named: namedBindingsAt(scope),
    query: (named) =>
      gatewayTables(named)
        .selectFrom("role_bindings")
        .select(["id", "role_id as roleId", "subject"])
        .where(isAt(scope))
        .orderBy("subject")
        .orderBy("id")
  });
