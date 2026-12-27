import type { RouteDefinition as RouteOf } from "@thresholdkit/routes";

import { catalogCommands } from "@thresholdkit/engine";
import { match, P } from "ts-pattern";

import type { RouteDefinition } from "../composition/createRouter";
import type { NamedAction } from "../composition/defineAction";
import type { CatalogOperation } from "./catalogOperations";

// The route of an action, which the Door runs by its name, and the route of an operation of the catalog.
export type ActionRoute = RouteOf<NamedAction>;
export type CatalogRoute = RouteOf<CatalogOperation>;

/** Gives a route to the handler of its kind, and answers what that handler returns. */
export const matchRoute = <OfAction, OfOperation>({
  action,
  operation,
  route
}: {
  action: (route: ActionRoute) => OfAction;
  operation: (route: CatalogRoute) => OfOperation;
  route: RouteDefinition;
  // oxlint-disable-next-line threshold/prefer-match-return-type -- `.returnType` of ts-pattern takes no type parameter
}): OfAction | OfOperation =>
  match(route)
    .with({ action: { policy: P.nonNullable } }, action)
    .with({ action: { name: P.union(catalogCommands.apply, catalogCommands.ledger, catalogCommands.read) } }, operation)
    .exhaustive();
