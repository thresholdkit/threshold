// Not a test run by vitest. Every call here must fail to compile.
import type { AccessActions } from "../access/accessActions";

import { defineRouter } from "../composition/defineRouter";
import { defineOutlet, type Outlet } from "./defineOutlet";
import { routesOfOutlets } from "./outletRoutes";

declare const access: AccessActions;
declare const current: Outlet<"v1">;
declare const older: Outlet<"v0">;
const { bindings, keys, ownership, roles } = access;
const { create, list, revoke } = keys;

// @ts-expect-error a version without its outlet
routesOfOutlets({});
// @ts-expect-error a version that the outlet does not have
routesOfOutlets({ current, older: current });
// @ts-expect-error the outlet of another version
routesOfOutlets({ current: older });
// @ts-expect-error a router that `defineOutlet` did not make
routesOfOutlets({ current: defineRouter((router) => router.get("/keys", keys.list)) });
// @ts-expect-error an object with the routes of an outlet
routesOfOutlets({ current: { routes: current.routes } });

// @ts-expect-error a group is missing
defineOutlet({ bindings, keys, ownership });
// @ts-expect-error an action is missing
defineOutlet({ bindings, keys: { create, list }, ownership, roles });
// @ts-expect-error an action that the outlet does not have
defineOutlet({ bindings, keys: { create, list, revoke, rotate: create }, ownership, roles });
defineOutlet({
  bindings,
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
// @ts-expect-error a version, which the definition has from `outletVersions`
defineOutlet({ ...access, version: "v1" });
