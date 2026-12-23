import type { ExpressionBuilder, Kysely, Transaction } from "kysely";

import { getErrorConstraint } from "@thresholdkit/engine";
import { nook, ok } from "@thresholdkit/utilities";

import type { GatewayDB } from "../database/gatewayDb";
import type { Subject } from "../identity/subject";
import type { ScopeRef } from "../structure/defineStructure";

import { gatewayTables } from "../database/gatewayTables";
import { array } from "../identity/expressions/array";
import { type ScopeWithId, storedScopeIdOf } from "../structure/scopeId";
import { accessErrorCodes } from "./accessErrorCodes";
import { BOUND_ROLE_CONSTRAINT, isUnownedOrOwnedBy } from "./roleStore";

// Bound at exactly this scope. `is` and `=`, so the index on the scope id is used.
export const isAt = (scope: ScopeRef) => (eb: ExpressionBuilder<GatewayDB, "role_bindings">) => {
  const scopeId = storedScopeIdOf(scope);

  return eb.and([
    eb("role_bindings.scope_kind", "=", scope.kind),
    scopeId === null ? eb("role_bindings.scope_id", "is", null) : eb("role_bindings.scope_id", "=", scopeId)
  ]);
};

// A role without an owner, or owned by a scope in the chain. Any other role answers like a missing one.
export const readGrantableRole = async ({
  ownerScopes,
  roleId,
  tx
}: {
  ownerScopes: readonly ScopeWithId[];
  roleId: string;
  tx: Transaction<unknown>;
}) =>
  gatewayTables(tx)
    .selectFrom("roles")
    .select((eb) => [
      "roles.scope_kind as scopeKind",
      array(
        eb
          .selectFrom("role_permissions")
          .select("role_permissions.permission")
          .whereRef("role_permissions.role_id", "=", "roles.id")
      ).as("permissions")
    ])
    .where("roles.id", "=", roleId)
    .where(isUnownedOrOwnedBy(ownerScopes))
    .executeTakeFirst();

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
    const inserted = await gatewayTables(tx)
      .insertInto("role_bindings")
      .values({ role_id: roleId, scope_id: storedScopeIdOf(scope), scope_kind: scope.kind, subject })
      .onConflict((conflict) => conflict.constraint("role_bindings_subject_role_id_scope_id_unique").doNothing())
      .returning("id")
      .executeTakeFirst();

    return inserted === undefined ? nook({ code: accessErrorCodes.conflict }) : ok({ id: inserted.id });
  } catch (error) {
    // The role was deleted after it was read.
    if (getErrorConstraint(error) === BOUND_ROLE_CONSTRAINT) {
      return nook({ code: accessErrorCodes.roleNotFound });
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
}) =>
  gatewayTables(tx)
    .selectFrom("role_bindings")
    .select((eb) =>
      array(
        eb
          .selectFrom("role_permissions")
          .select("role_permissions.permission")
          .whereRef("role_permissions.role_id", "=", "role_bindings.role_id")
      ).as("permissions")
    )
    .where("role_bindings.id", "=", bindingId)
    .where(isAt(scope))
    .executeTakeFirst();

export const deleteBinding = async ({
  bindingId,
  scope,
  tx
}: {
  bindingId: string;
  scope: ScopeRef;
  tx: Transaction<unknown>;
}) => {
  const deleted = await gatewayTables(tx)
    .deleteFrom("role_bindings")
    .where("role_bindings.id", "=", bindingId)
    .where(isAt(scope))
    .returning("id")
    .executeTakeFirst();

  // Another request removed it after it was read.
  return deleted === undefined ? nook({ code: accessErrorCodes.bindingNotFound }) : ok();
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
  const binding = await gatewayTables(db)
    .selectFrom("role_bindings")
    .select("id")
    .where("subject", "=", subject)
    .where(isAt(scope))
    .limit(1)
    .executeTakeFirst();

  return binding !== undefined;
};

export const listBindings = async ({ db, scope }: { db: Kysely<unknown>; scope: ScopeRef }) =>
  gatewayTables(db)
    .selectFrom("role_bindings")
    .select(["id", "role_id as roleId", "subject"])
    .where(isAt(scope))
    .orderBy("subject")
    .orderBy("id")
    .execute();
