import type { z } from "zod";

import type { RouteDefinition, RouteTarget } from "./defineRouter";

// The path of a module itself, and of a group's first route.
export const ROOT_PATH = "/";

export type GroupOptions = { query?: z.ZodObject; target?: RouteTarget };

// The query of a group and that of a route under it as one object schema, which keeps the checks of both. They have no
// param in common. A param that neither declares is refused when either is strict.
const joinQueries = ({ inner, outer }: { inner: z.ZodObject; outer: z.ZodObject }): z.ZodObject => {
  // Zod has no method that takes the checks of one schema over to another: `safeExtend` keeps only those of the schema
  // that it is called on. A check is typed by the object that it came from, and here it gets that object's params too.
  const innerChecks = (inner._zod.def.checks ?? []) as z.core.$ZodCheck<Record<string, unknown>>[];
  const joined = outer.safeExtend(inner.shape).check(...innerChecks);
  const { catchall } = inner._zod.def;

  return catchall && outer._zod.def.catchall?._zod.def.type !== "never" ? joined.catchall(catchall) : joined;
};

type Placeable = Pick<RouteDefinition, "path" | "query" | "target">;

// A route as a group leaves it: under the group's path, with the group's query and, when it has none, its target. An
// inner group has placed the route first, so the nearest target stays, as a whole.
export const placeRoute = <Route extends Placeable>({
  options: { query, target } = {},
  prefix,
  route
}: {
  options?: GroupOptions;
  prefix: string;
  route: Route;
}): Route => {
  const placed: Route = { ...route, path: route.path === ROOT_PATH ? prefix : `${prefix}${route.path}` };

  if (target && !placed.target) {
    placed.target = target;
  }

  if (query) {
    placed.query = placed.query === undefined ? query : joinQueries({ inner: placed.query, outer: query });
  }

  return placed;
};
