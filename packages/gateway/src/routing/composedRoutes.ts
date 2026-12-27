import type { CollectedRouter } from "@thresholdkit/routes";

import type { Module } from "../composition/defineModule";
import type { RootApi } from "./defineRootApi";

import { createRouter } from "../composition/createRouter";
import { type NamedAction } from "../composition/defineAction";

// The versions of the API. A module's routes belong to each of them, and only `composeRouter` puts them into paths.
export const apiVersions = ["v1"] as const;

/** Makes the one router of a server: the root API, then the routes of each module under `/<version>/<name>`. */
export const composeRouter = ({ modules, rootApi }: { modules: readonly Module[]; rootApi: RootApi }) => {
  const mounted = modules.flatMap(({ name, router }) =>
    router ? apiVersions.map((version) => ({ path: `/${version}/${name}` as const, router })) : []
  );
  // Each step is a new router that uses the one before it, so no type has to grow with the number of modules.
  const composed = mounted.reduce<CollectedRouter<NamedAction>>(
    (before, { path, router }) => createRouter((next) => next.use(before).group(path, (group) => group.use(router))),
    rootApi
  );

  return createRouter((router) => router.use(composed));
};
