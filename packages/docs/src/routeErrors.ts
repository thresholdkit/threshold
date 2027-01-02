import { actionErrors, type ErrorDefinition, gateErrors, httpErrors, matchRoute } from "@thresholdkit/gateway";

import type { DocumentedRoute } from "./documented";

import { takesBody } from "./routeSchemas";

// What the gate can refuse a request of this route with.
const gateErrorsOf = ({
  hasAdmission,
  hasDefaultScope,
  route
}: {
  hasAdmission: boolean;
  hasDefaultScope: boolean;
  route: DocumentedRoute;
}): ReadonlyArray<ErrorDefinition> => [
  gateErrors.unauthenticated,
  gateErrors.forbidden,
  gateErrors.scopeUnavailable,
  gateErrors.targetInvalid,
  // A route that takes its target from its path always names one.
  ...(hasDefaultScope || ("target" in route && route.target) ? [] : [gateErrors.targetMissing]),
  // Only an operation of the catalog needs a tenant: an action gets whatever the target is.
  ...matchRoute({ action: () => [], operation: () => [gateErrors.tenantRequired], route }),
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
  route: DocumentedRoute;
}): ReadonlyArray<ErrorDefinition> => {
  const all = [
    ...gateErrorsOf({ hasAdmission, hasDefaultScope, route }),
    // Also without a declared body or query: what a route passes to its action is checked, and an unknown parameter
    // of a query is refused there.
    actionErrors.invalidInput,
    ...(takesBody(route) ? [httpErrors.bodyTooLarge] : []),
    ...route.action.errors,
    httpErrors.internalError
  ];

  // A code means one thing, so one declaration of it is enough.
  return [...new Map(all.map((error) => [error.code, error])).values()];
};
