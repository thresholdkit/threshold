// Not a test run by vitest. Every call here must fail to compile.
import type { AccessActions } from "../access/accessActions";
import type { Composition } from "../composition/defineComposition";

import { createRouter } from "../composition/createRouter";
import { catalogOperations } from "./catalogOperations";
import { defineRootApi, type RootApi } from "./defineRootApi";

declare const access: AccessActions;
declare const rootApi: RootApi;
declare const takeRootApi: (rootApi: Composition<null, string>["rootApi"]) => void;
const { bindings, keys, ownership, roles } = access;
const { create, list, revoke } = keys;
const { apply, ledger, read } = catalogOperations;
const catalog = catalogOperations;

// @ts-expect-error a router that `defineRootApi` did not make
takeRootApi(createRouter((router) => router.get("/keys", keys.list)));
// @ts-expect-error an object with only `getRoutes`
takeRootApi({ getRoutes: rootApi.getRoutes });

// @ts-expect-error the functions under a version, which the caller does not give
defineRootApi({ current: access });
// @ts-expect-error a group is missing
defineRootApi({ bindings, catalog, keys, ownership });
// @ts-expect-error an action is missing
defineRootApi({ bindings, catalog, keys: { create, list }, ownership, roles });
// @ts-expect-error an action that the root API does not have
defineRootApi({ bindings, catalog, keys: { create, list, revoke, rotate: create }, ownership, roles });
defineRootApi({
  bindings,
  catalog,
  keys: {
    // @ts-expect-error two actions swapped
    create: revoke,
    list,
    // @ts-expect-error two actions swapped
    revoke: create
  },
  ownership,
  roles
});
// @ts-expect-error a version, which the caller does not give
defineRootApi({ ...access, catalog, version: "v1" });
// @ts-expect-error an operation is missing
defineRootApi({ ...access, catalog: { apply, read } });
defineRootApi({
  ...access,
  catalog: {
    apply,
    // @ts-expect-error two operations swapped
    ledger: read,
    // @ts-expect-error two operations swapped
    read: ledger
  }
});
