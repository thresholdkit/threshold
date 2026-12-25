import type { ThresholdModule } from "../composition/defineThresholdModule";

import { ROOT_PATH, type RouteDefinition } from "./defineRouter";

// The versions of the API. A route belongs to each of them, and only `routesOf` puts them into paths.
export const apiVersions = ["v1"] as const;

// A module's routes with their full paths.
export const routesOf = ({ name, router }: ThresholdModule): readonly RouteDefinition[] =>
  apiVersions.flatMap((version) =>
    (router?.routes ?? []).map((route) => ({
      ...route,
      path: route.path === ROOT_PATH ? `/${version}/${name}` : `/${version}/${name}${route.path}`
    }))
  );
