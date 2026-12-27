import type { AccessActions } from "../access/accessActions";
import type { RouteDefinition } from "../composition/createRouter";

import { type Outlet, type outletVersions } from "./defineOutlet";
import { outlet } from "./outlet";

// One outlet for each version of `outletVersions`. Returns their routes with their full paths,
// `/threshold/<version>/...`.
export const routesOfOutlets = (outlets: {
  [Slot in keyof typeof outletVersions]: Outlet<(typeof outletVersions)[Slot]>;
}): readonly RouteDefinition[] => Object.values(outlets).flatMap(({ routes }) => routes);

/** The routes of the outlet: those that every server has, whatever its modules are, in each supported version. */
export const outletRoutesOf = (access: AccessActions) => routesOfOutlets({ current: outlet(access) });
