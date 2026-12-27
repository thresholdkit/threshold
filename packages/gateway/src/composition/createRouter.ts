import { createRouterFactory, type RouteDefinition as RouteOf } from "@thresholdkit/routes";

import type { actionClasses } from "./actionClasses";
import type { NamedAction } from "./defineAction";

export type RouteDefinition = RouteOf<NamedAction>;

/**
 * Declares a module's HTTP routes, each running one of its actions, mounted at `/<module name>` under the API version. `build` chains them
 * on the router it gets and returns the chain: every call returns a new router, so a result that is dropped adds nothing.
 */
export const createRouter = createRouterFactory<NamedAction, typeof actionClasses.read>();
