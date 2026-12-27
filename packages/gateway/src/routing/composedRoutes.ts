import { placeRoute } from "@thresholdkit/routes";

import type { RouteDefinition } from "../composition/createRouter";
import type { Module } from "../composition/defineModule";

// The versions of the API. A route belongs to each of them, and only `routesOf` puts them into paths.
export const apiVersions = ["v1"] as const;

// A module's routes with their full paths.
export const routesOf = ({ name, router }: Module): readonly RouteDefinition[] =>
  apiVersions.flatMap((version) =>
    (router?.getRoutes() ?? []).map((route) => placeRoute({ prefix: `/${version}/${name}`, route }))
  );
