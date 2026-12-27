import { createRouterFactory, type RouteDefinition as RouteOf } from "@thresholdkit/routes";

import type { CatalogOperation } from "../routing/catalogOperations";
import type { actionClasses } from "./actionClasses";
import type { NamedAction } from "./defineAction";

// What a route runs: an action, or an operation of the catalog.
export type RoutedOperation = CatalogOperation | NamedAction;

export type RouteDefinition = RouteOf<RoutedOperation>;

/**
 * Declares a module's HTTP routes, each running one of its actions, mounted at `/<module name>` under the API version. `build` chains them
 * on the router it gets and returns the chain: every call returns a new router, so a result that is dropped adds nothing.
 *
 * The root API's routes are declared with it too, and also run the operations of the catalog.
 */
export const createRouter = createRouterFactory<RoutedOperation, typeof actionClasses.read>();
