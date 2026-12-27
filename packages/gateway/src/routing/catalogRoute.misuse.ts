// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import type { RouteDefinition } from "../composition/createRouter";

import { matchRoute } from "./catalogRoute";

declare const route: RouteDefinition;

// @ts-expect-error no handler for the route of an operation of the catalog
matchRoute({ action: () => null, route });

// @ts-expect-error no handler for the route of an action
matchRoute({ operation: () => null, route });
