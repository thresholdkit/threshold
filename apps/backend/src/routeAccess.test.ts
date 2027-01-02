// The app has exactly the routes of the table, each with the policy that its row names. A catalog route carries no policy
// of its own, so who may use it is proven against PostgreSQL only.
import { composition } from "@thresholdkit/community";
import { matchRoute } from "@thresholdkit/gateway";
import { describe, expect, it } from "vite-plus/test";

import { routeRows } from "./routeAccess.testUtils";

const byRoute = <Row extends { method: string; path: string }>(rows: ReadonlyArray<Row>) =>
  rows.toSorted((first, second) => `${first.method} ${first.path}`.localeCompare(`${second.method} ${second.path}`));

describe("who may use the app's routes", () => {
  it("is written down for every route, with its policy", () => {
    const declared = composition.router.getRoutes().map((route) =>
      matchRoute({
        action: ({ action, method, path }) => ({ method, path, policy: action.policy }),
        operation: ({ method, path }) => ({ method, path, policy: null }),
        route
      })
    );
    const written = routeRows.map(({ declares, method, path }) => ({ method, path, policy: declares }));

    expect(byRoute(declared)).toStrictEqual(byRoute(written));
  });
});
