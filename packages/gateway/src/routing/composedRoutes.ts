import type { ThresholdModule } from "../composition/defineThresholdModule";

import { ROOT_PATH, type RouteDefinition } from "./defineRouter";

// A module's routes with their full paths.
export const routesOf = ({ name, router }: ThresholdModule): readonly RouteDefinition[] =>
  (router?.routes ?? []).map((route) => ({
    ...route,
    path: route.path === ROOT_PATH ? `/v1/${name}` : `/v1/${name}${route.path}`
  }));
