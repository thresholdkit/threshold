import {
  actionErrors,
  type ErrorDefinition,
  gateErrors,
  httpErrors,
  isCatalogRoute,
  takesBody
} from "@thresholdkit/gateway";

import type { ServedRoute } from "../http/servedRoute";

// What the gate can refuse a request of this route with.
const gateErrorsOf = ({
  hasAdmission,
  hasDefaultScope,
  route
}: {
  hasAdmission: boolean;
  hasDefaultScope: boolean;
  route: ServedRoute;
}): readonly ErrorDefinition[] => [
  gateErrors.unauthenticated,
  gateErrors.forbidden,
  gateErrors.scopeUnavailable,
  gateErrors.targetInvalid,
  // A route that takes its target from its path always names one.
  ...(hasDefaultScope || ("target" in route && route.target) ? [] : [gateErrors.targetMissing]),
  // Only a command of the catalog needs a tenant: an action gets whatever the target is.
  ...(isCatalogRoute(route) ? [gateErrors.tenantRequired] : []),
  ...(hasAdmission ? [gateErrors.admissionDenied] : [])
];

// Every error that a request of this route can be answered with.
export const routeErrors = ({
  hasAdmission,
  hasDefaultScope,
  route
}: {
  hasAdmission: boolean;
  hasDefaultScope: boolean;
  route: ServedRoute;
}): readonly ErrorDefinition[] => {
  const all = [
    ...gateErrorsOf({ hasAdmission, hasDefaultScope, route }),
    // Also without a declared body or query: what a route passes to its action is checked, and an unknown parameter
    // of a query is refused there.
    actionErrors.invalidInput,
    ...(takesBody(route) ? [httpErrors.bodyTooLarge] : []),
    ...(isCatalogRoute(route) ? route.errors : route.action.errors),
    httpErrors.internalError
  ];

  // A code means one thing, so one declaration of it is enough.
  return [...new Map(all.map((error) => [error.code, error])).values()];
};
