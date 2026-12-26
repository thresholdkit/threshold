import type { AccessActions } from "../access/accessActions";
import type { catalogOperations } from "./catalogOperations";
import type { CatalogRoute, OutletRoute } from "./catalogRoute";

import { defineRouter, ROOT_PATH, type RouteDefinition, routeMethods } from "./defineRouter";

// The first segment of every path of the outlet.
export const outletPath = "/threshold";

// The versions of the outlet, which have nothing to do with those of the modules' routes. An older one would stand beside
// the current one as `legacy`.
export const outletVersions = { current: "v1" } as const;

// What an outlet runs, by name: each of the gateway's actions and catalog commands.
type OutletFunctions = AccessActions & { catalog: typeof catalogOperations };

declare const definedOutlet: unique symbol;

// Type-only brand: only defineOutlet returns it, so a plain router is refused where outlets are put together. It carries
// the version of the outlet.
export type Outlet<Version extends string> = {
  // With their full paths, `/threshold/<version>/...`.
  routes: readonly OutletRoute[];
  readonly [definedOutlet]: Version;
};

// The catalog's commands run no action, which a router adds no route for, so their routes are written here and put in
// their group as they are.
const catalogRoutes = ({ apply, ledger, read }: OutletFunctions["catalog"]): readonly CatalogRoute[] => [
  { ...apply, method: routeMethods.post, path: "/apply" },
  { ...ledger, method: routeMethods.get, path: "/ledger" },
  { ...read, method: routeMethods.get, path: ROOT_PATH }
];

/**
 * Defines the current version of the outlet from what it runs, each action and catalog command under its name. The
 * method and path of each are here. The request names its scope as the target, never in a path.
 */
export const defineOutlet = ({ bindings, catalog, keys, ownership, roles }: OutletFunctions) => {
  const { routes } = defineRouter((router) =>
    router.group(outletPath, (threshold) =>
      threshold.group(`/${outletVersions.current}`, (version) =>
        version
          .group("/bindings", (group) =>
            group
              .get("/", bindings.list)
              .post("/", bindings.grant)
              .delete("/:bindingId", bindings.revoke, { input: ({ params }) => ({ bindingId: params.bindingId }) })
          )
          .group("/catalog", (group) => ({
            ...group,
            routes: catalogRoutes(catalog) as unknown as readonly RouteDefinition[]
          }))
          .group("/keys", (group) =>
            group
              .get("/", keys.list)
              .post("/", keys.create)
              // Not a `delete`: it takes a body, and the key stays stored.
              .post("/revoke", keys.revoke)
          )
          .group("/ownership", (group) => group.post("/transfer", ownership.transfer))
          .group("/roles", (group) =>
            group
              .get("/", roles.list)
              .post("/", roles.create)
              .delete("/:roleId", roles.delete, { input: ({ params }) => ({ roleId: params.roleId }) })
          )
      )
    )
  );

  // The brand exists only in types, so this cast adds nothing at runtime.
  return { routes } as Outlet<typeof outletVersions.current>;
};
