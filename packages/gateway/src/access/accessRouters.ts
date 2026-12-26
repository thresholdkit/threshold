import { type CollectedRouter } from "@thresholdkit/routes";

import type { NamedAction } from "../composition/defineAction";
import type { Module } from "../composition/defineModule";
import type { RoutesFit } from "../routing/routesFit";
import type { AccessActions } from "./accessActions";

import { defineRouter } from "../composition/defineRouter";
import { type ReservedName, reservedName } from "../composition/reservedNames";
import { INSTANCE_KIND } from "../structure/defineStructure";

/**
 * The routes of the role bindings. The request names the scope as its target, never in a path.
 *
 * - `GET /bindings` lists the bindings at the target.
 * - `POST /bindings` grants a role to a user or a key at the target.
 * - `DELETE /bindings/:bindingId` removes a binding from the target.
 */
const bindingRouter = ({ grant, list, revoke }: AccessActions["bindings"]) =>
  defineRouter((router) =>
    router
      .get("/", list)
      .post("/", grant)
      .delete("/:bindingId", revoke, { input: ({ params }) => ({ bindingId: params.bindingId }) })
  );

/**
 * The routes of the API keys.
 *
 * - `GET /keys` lists the keys bound at the target.
 * - `POST /keys` creates a key with a role at the target.
 * - `POST /keys/revoke` revokes a key. It is a `post` because it takes a body, and the key stays stored.
 */
const keyRouter = ({ create, list, revoke }: AccessActions["keys"]) =>
  defineRouter((router) => router.get("/", list).post("/", create).post("/revoke", revoke));

/**
 * The routes of the ownership.
 *
 * - `POST /ownership/transfer` moves the target to a new owner.
 */
const ownershipRouter = ({ transfer }: AccessActions["ownership"]) =>
  defineRouter((router) => router.post("/transfer", transfer));

/**
 * The routes of the roles.
 *
 * - `GET /roles` lists the roles of the target and of the scopes around it.
 * - `POST /roles` creates a role that the target owns.
 * - `DELETE /roles/:roleId` deletes a role that the target owns.
 */
const roleRouter = ({ create, delete: remove, list }: AccessActions["roles"]) =>
  defineRouter((router) =>
    router
      .get("/", list)
      .post("/", create)
      .delete("/:roleId", remove, { input: ({ params }) => ({ roleId: params.roleId }) })
  );

// A set of the gateway's own actions with its routes, in the shape of a module, so that the same checks and the same
// path building apply to it. It does not compile while an action of the set has no route.
const toAccessModule = <Actions extends Readonly<Record<string, NamedAction>>, Routed extends string>({
  actions,
  name,
  router
}: {
  actions: Actions;
  name: ReservedName;
  router: CollectedRouter<NamedAction, Routed>;
} & RoutesFit<Actions[keyof Actions]["name"], Routed>): Module => ({
  actions,
  name,
  router,
  scopeKinds: [INSTANCE_KIND]
});

export const toAccessModules = ({ bindings, keys, ownership, roles }: AccessActions): readonly Module[] => [
  toAccessModule({ actions: bindings, name: reservedName.bindings, router: bindingRouter(bindings) }),
  toAccessModule({ actions: keys, name: reservedName.keys, router: keyRouter(keys) }),
  toAccessModule({ actions: ownership, name: reservedName.ownership, router: ownershipRouter(ownership) }),
  toAccessModule({ actions: roles, name: reservedName.roles, router: roleRouter(roles) })
];
