import type { Refused } from "@thresholdkit/utilities";

// Refuses a router that leaves an action without a route, or that routes an action which is not declared.
export type RoutesFit<Action extends string, Routed extends string> = [Exclude<Action, Routed>] extends [never]
  ? [Exclude<Routed, Action>] extends [never]
    ? unknown
    : Refused<"a route runs an action that the module does not declare">
  : Refused<"an action of the module has no route">;
