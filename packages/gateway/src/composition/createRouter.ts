import {
  createRouterFactory,
  type RootChain,
  type RootRouter,
  type RouteDefinition as RouteOf
} from "@thresholdkit/routes";

import type { CatalogOperation } from "../routing/catalogOperations";
import type { actionClasses } from "./actionClasses";
import type { NamedAction } from "./defineAction";

// What a route runs: an action, or an operation of the catalog.
export type RoutedOperation = CatalogOperation | NamedAction;

export type RouteDefinition = RouteOf<RoutedOperation>;

type ReadClass = typeof actionClasses.read;

/**
 * What `createRouter` gives. It keeps this name in the declarations of a package that exports a router, which would
 * otherwise have to name a type of a package that it does not depend on. The empty object is what keeps the name: a
 * plain alias of another alias loses it.
 */
export type DeclaredRouter<Routes extends string, Names extends string, Kinds extends string> = {} & RootRouter<
  RoutedOperation,
  ReadClass,
  Routes,
  Names,
  Kinds
>;

/**
 * Declares a module's HTTP routes, each running one of its actions, mounted at `/<module name>` under the API version. `build` chains them
 * on the router it gets and returns the chain: every call returns a new router, so a result that is dropped adds nothing.
 *
 * The root API's routes are declared with it too, and also run the operations of the catalog.
 */
export const createRouter: <Routes extends string, Names extends string, Kinds extends string>(
  build: RootChain<RoutedOperation, ReadClass, Routes, Names, Kinds>
) => DeclaredRouter<Routes, Names, Kinds> = createRouterFactory<RoutedOperation, ReadClass>();
