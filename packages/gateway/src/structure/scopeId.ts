import { type ScopeRef, INSTANCE_KIND } from "./structure";

// Owner stores are asked by id, and the instance has none, so its kind stands in.
export const scopeIdOf = (scope: ScopeRef) => ("id" in scope ? scope.id : INSTANCE_KIND);
