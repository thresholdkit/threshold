import type { AccessActions } from "../access/accessActions";

import { createRouter, type RouteDefinition } from "../composition/createRouter";

// The first segment of every path of the outlet.
const outletPath = "/threshold";

// The versions of the outlet, which have nothing to do with those of the modules' routes. An older one would stand beside
// the current one as `legacy`.
export const outletVersions = { current: "v1" } as const;

declare const definedOutlet: unique symbol;

// Type-only brand: only defineOutlet returns it, so a plain router is refused where outlets are put together. It carries
// the version of the outlet.
export type Outlet<Version extends string> = {
  // With their full paths, `/threshold/<version>/...`.
  routes: readonly RouteDefinition[];
  readonly [definedOutlet]: Version;
};

/**
 * Defines the current version of the outlet from what it runs, each action under its name. The method and path of each
 * are here. The request names its scope as the target, never in a path.
 */
export const defineOutlet = ({ bindings, keys, ownership, roles }: AccessActions) => {
  const routes = createRouter((router) =>
    router.group(outletPath, (threshold) =>
      threshold.group(`/${outletVersions.current}`, (version) =>
        version
          .group("/bindings", (group) =>
            group
              .get("/", bindings.list)
              .post("/", bindings.grant)
              .delete("/:bindingId", bindings.revoke, { input: ({ params }) => ({ bindingId: params.bindingId }) })
          )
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
  ).getRoutes();

  // The brand exists only in types, so this cast adds nothing at runtime.
  return { routes } as Outlet<typeof outletVersions.current>;
};
