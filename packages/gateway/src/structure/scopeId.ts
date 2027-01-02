import { type ScopeRef, INSTANCE_KIND } from "./defineStructure";

// Every scope but the instance.
export type ScopeWithId = Extract<ScopeRef, { id: string }>;

const hasId = (scope: ScopeRef): scope is ScopeWithId => "id" in scope;

// Owner stores are asked by id, and the instance has none, so its kind stands in.
export const scopeIdOf = (scope: ScopeRef) => (hasId(scope) ? scope.id : INSTANCE_KIND);

// One text for one scope, however many objects name it. JSON keeps a ":" in a kind or an id from joining two scopes into one.
export const scopeKeyOf = (scope: ScopeRef) => JSON.stringify([scope.kind, scopeIdOf(scope)]);

export const isSameScope = (scope: ScopeRef, other: ScopeRef) =>
  scope.kind === other.kind && scopeIdOf(scope) === scopeIdOf(other);

// The id as the gateway's tables hold it: the instance has none there.
export const storedScopeIdOf = (scope: ScopeRef) => (hasId(scope) ? scope.id : null);

// For what only a scope with an id can do, such as own a role.
export const scopeWithIdOrNull = (scope: ScopeRef) => (hasId(scope) ? scope : null);

export const scopesWithId = (scopes: ReadonlyArray<ScopeRef>) => scopes.filter(hasId);
