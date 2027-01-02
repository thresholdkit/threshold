// Who may use each route of the app, one row for each, with a request that a caller who may use it gets done. A new route
// or a changed policy needs its row written or changed here.
import { accessPermissions, createKeySubject } from "@thresholdkit/gateway";
import { type Nullable, type UnionOf, type ReadonlyList } from "@thresholdkit/utilities";

import { applyRequest } from "./runtime.testUtils";

type Permission = UnionOf<typeof accessPermissions>;

// What a request can name: a role that nothing is bound to, and another key with its binding.
export type Named = { bindingId: string; keyId: string; roleId: string };

type Route<Given> = {
  method: "DELETE" | "GET" | "POST";
  path: `/threshold/v1/${string}`;
  request: (given: Given) => { body?: unknown; path: string };
  status: number;
};

type RouteTable = {
  // Open to every caller with a valid key. `unboundAnswer` is what one without any binding gets.
  list: ReadonlyList<Route<Named & { callerKeyId: string }> & { declares: { list: true }; unboundAnswer: unknown }>;
  owner: ReadonlyList<Route<Named> & { declares: { owner: true } }>;
  permission: ReadonlyList<
    Route<Named> & {
      // The policy on the route itself. A catalog route carries none.
      declares: Nullable<{ permission: Permission }>;
      // What a caller must hold to get the request done.
      needs: readonly [Permission, ...Permission[]];
    }
  >;
};

export const routeTable = {
  list: [
    {
      declares: { list: true },
      method: "GET",
      path: "/threshold/v1/roles",
      request: () => ({ path: "/threshold/v1/roles" }),
      status: 200,
      unboundAnswer: { roles: [] }
    },
    {
      declares: { list: true },
      method: "POST",
      path: "/threshold/v1/keys/revoke",
      // The caller's own key. To revoke another one, a caller needs permissions.
      request: ({ callerKeyId }) => ({ body: { keyId: callerKeyId }, path: "/threshold/v1/keys/revoke" }),
      status: 200,
      unboundAnswer: { transferred: [] }
    }
  ],
  owner: [
    {
      declares: { owner: true },
      method: "POST",
      path: "/threshold/v1/ownership/transfer",
      request: ({ keyId }) => ({ body: { to: createKeySubject(keyId) }, path: "/threshold/v1/ownership/transfer" }),
      status: 200
    }
  ],
  permission: [
    {
      declares: { permission: accessPermissions.bindingsManage },
      method: "GET",
      needs: [accessPermissions.bindingsManage],
      path: "/threshold/v1/bindings",
      request: () => ({ path: "/threshold/v1/bindings" }),
      status: 200
    },
    {
      declares: { permission: accessPermissions.bindingsManage },
      method: "POST",
      needs: [accessPermissions.bindingsManage],
      path: "/threshold/v1/bindings",
      request: ({ keyId, roleId }) => ({
        body: { roleId, subject: createKeySubject(keyId) },
        path: "/threshold/v1/bindings"
      }),
      status: 200
    },
    {
      declares: { permission: accessPermissions.bindingsManage },
      method: "DELETE",
      needs: [accessPermissions.bindingsManage],
      path: "/threshold/v1/bindings/:bindingId",
      request: ({ bindingId }) => ({ path: `/threshold/v1/bindings/${bindingId}` }),
      status: 200
    },
    {
      declares: null,
      method: "POST",
      needs: [accessPermissions.catalogMigrate],
      path: "/threshold/v1/catalog/apply",
      request: () => ({ body: applyRequest, path: "/threshold/v1/catalog/apply" }),
      status: 200
    },
    {
      declares: null,
      method: "GET",
      needs: [accessPermissions.catalogRead],
      path: "/threshold/v1/catalog/ledger",
      request: () => ({ path: "/threshold/v1/catalog/ledger" }),
      status: 200
    },
    {
      declares: null,
      method: "GET",
      needs: [accessPermissions.catalogRead],
      path: "/threshold/v1/catalog",
      request: () => ({ path: "/threshold/v1/catalog" }),
      status: 200
    },
    {
      declares: { permission: accessPermissions.keysManage },
      method: "GET",
      needs: [accessPermissions.keysManage],
      path: "/threshold/v1/keys",
      request: () => ({ path: "/threshold/v1/keys" }),
      status: 200
    },
    {
      declares: { permission: accessPermissions.keysManage },
      method: "POST",
      // A new key comes with a role, and giving a role takes the right to manage bindings.
      needs: [accessPermissions.keysManage, accessPermissions.bindingsManage],
      path: "/threshold/v1/keys",
      request: ({ roleId }) => ({ body: { name: "made", roleId }, path: "/threshold/v1/keys" }),
      status: 200
    },
    {
      declares: { permission: accessPermissions.rolesManage },
      method: "POST",
      needs: [accessPermissions.rolesManage],
      path: "/threshold/v1/roles",
      request: () => ({
        body: { name: "made", permissions: [], scopeKind: "instance" },
        path: "/threshold/v1/roles"
      }),
      status: 200
    },
    {
      declares: { permission: accessPermissions.rolesManage },
      method: "DELETE",
      needs: [accessPermissions.rolesManage],
      path: "/threshold/v1/roles/:roleId",
      request: ({ roleId }) => ({ path: `/threshold/v1/roles/${roleId}` }),
      status: 200
    }
  ]
} as const satisfies RouteTable;

export const routeRows = [...routeTable.list, ...routeTable.owner, ...routeTable.permission];
