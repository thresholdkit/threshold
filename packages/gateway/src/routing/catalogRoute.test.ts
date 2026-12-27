import { routeMethods } from "@thresholdkit/routes";
import { describe, expect, it } from "vite-plus/test";

import { noTenancy } from "../composition/composition.testUtils";
import { defineComposition } from "../composition/defineComposition";
import { instanceOnly } from "../structure/instanceOnly";
import { catalogOperations } from "./catalogOperations";
import { matchRoute } from "./catalogRoute";

const { access } = defineComposition({ modules: [], structure: instanceOnly, tenancy: noTenancy });

describe("matchRoute", () => {
  it.each([
    {
      expected: ["action", "keys.list"],
      route: { action: access.keys.list, method: routeMethods.get, path: "/keys" },
      what: "an action"
    },
    {
      expected: ["operation", "catalog.read"],
      route: { action: catalogOperations.read, method: routeMethods.get, path: "/catalog" },
      what: "an operation of the catalog"
    }
  ] as const)("gives the route of $what to its handler", ({ expected, route }) => {
    const answered = matchRoute({
      action: ({ action }) => ["action", action.name],
      operation: ({ action }) => ["operation", action.name],
      route
    });

    expect(answered).toStrictEqual(expected);
  });
});
