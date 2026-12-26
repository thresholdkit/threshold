import type { Composition, RouteDefinition, Structure } from "@thresholdkit/gateway";

// The routes of the root API and of the modules have one shape.
export type DocumentedRoute = RouteDefinition;

// What a document reads of a composition.
export type DocumentedComposition = Pick<Composition<unknown, string>, "modules" | "router"> & {
  structure: Pick<Structure<unknown, string>, "defaultScope" | "scopeKinds">;
};
