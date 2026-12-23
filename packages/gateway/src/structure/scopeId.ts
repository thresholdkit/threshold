import { type ScopeRef, INSTANCE_KIND } from "./defineStructure";

// Every scope but the instance.
export type ScopeWithId = Extract<ScopeRef, { id: string }>;

const hasId = (scope: ScopeRef): scope is ScopeWithId => "id" in scope;

// Owner stores are asked by id, and the instance has none, so its kind stands in.
export const scopeIdOf = (scope: ScopeRef) => (hasId(scope) ? scope.id : INSTANCE_KIND);

// For what only a scope with an id can do, such as own a role.
export const scopeWithIdOrNull = (scope: ScopeRef) => (hasId(scope) ? scope : null);

export const scopesWithId = (scopes: readonly ScopeRef[]) => scopes.filter(hasId);
