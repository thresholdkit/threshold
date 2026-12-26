import type { UnionOf } from "@thresholdkit/utilities";

import type { catalogOperations } from "./catalogOperations";
import type { RouteDefinition, routeMethods } from "./defineRouter";

type CatalogOperation = UnionOf<typeof catalogOperations>;

// An operation with a body is posted, and the others are read.
type Routed<Of extends CatalogOperation> = Of extends CatalogOperation
  ? Of & {
      method: Of extends { body: unknown } ? typeof routeMethods.post : typeof routeMethods.get;
      path: `/${string}`;
    }
  : never;

export type CatalogRoute = Routed<CatalogOperation>;

export type OutletRoute = CatalogRoute | RouteDefinition;

export const isCatalogRoute = (route: OutletRoute): route is CatalogRoute => "command" in route;

/** The name of what a route runs: its command of the catalog, or its action. */
export const commandOrActionOf = (route: OutletRoute): string =>
  isCatalogRoute(route) ? route.command : route.action.name;
