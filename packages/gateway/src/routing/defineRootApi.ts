import type { AccessActions } from "../access/accessActions";
import type { catalogOperations } from "./catalogOperations";

import { createRouter } from "../composition/createRouter";

// The first segment of every path of the root API.
export const rootApiPath = "/threshold";

// The versions of the root API, which have nothing to do with those of the modules' routes.
export const rootApiVersions = { current: "v1" } as const;

// What the root API runs, by name: each of the gateway's actions and catalog commands.
type RootApiFunctions = AccessActions & { catalog: typeof catalogOperations };

// The router of the current version of the root API. The method and path of each are here. The request names its scope
// as the target, never in a path.
const rootApiRouter = ({ bindings, catalog, keys, ownership, roles }: RootApiFunctions) =>
  createRouter((router) =>
    router.group(rootApiPath, (threshold) =>
      threshold.group(`/${rootApiVersions.current}`, (version) =>
        version
          .group("/bindings", (group) =>
            group
              .get("/", bindings.list)
              .post("/", bindings.grant)
              .delete("/:bindingId", bindings.revoke, { input: ({ params }) => ({ bindingId: params.bindingId }) })
          )
          .group("/catalog", (group) =>
            group.post("/apply", catalog.apply).get("/ledger", catalog.ledger).get("/", catalog.read)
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
  );

declare const definedRootApi: unique symbol;

// Type-only brand: only defineRootApi returns it, so a plain router is not taken for the root API. Its routes have their
// full paths, `/threshold/<version>/...`.
export type RootApi = ReturnType<typeof rootApiRouter> & { readonly [definedRootApi]: true };

/** Defines the root API from what it runs, each action and catalog command under its name. */
export const defineRootApi = (functions: RootApiFunctions) =>
  // The brand exists only in types, so this cast adds nothing at runtime.
  rootApiRouter(functions) as RootApi;
