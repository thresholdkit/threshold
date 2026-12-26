import { ROOT_PATH } from "@thresholdkit/routes";

import type { Module } from "../composition/defineModule";

import { type RouteDefinition } from "../composition/defineRouter";

// The versions of the API. A route belongs to each of them, and only `routesOf` puts them into paths.
export const apiVersions = ["v1"] as const;

// A module's routes with their full paths.
export const routesOf = ({ name, router }: Module): readonly RouteDefinition[] =>
  apiVersions.flatMap((version) =>
    (router?.routes ?? []).map((route) => ({
      ...route,
      path: route.path === ROOT_PATH ? `/${version}/${name}` : `/${version}/${name}${route.path}`
    }))
  );
