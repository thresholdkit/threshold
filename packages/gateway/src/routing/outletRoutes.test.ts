import { catalogCommands } from "@thresholdkit/engine";
import { describe, expect, it } from "vite-plus/test";

import { noTenancy } from "../composition/composition.testUtils";
import { defineComposition } from "../composition/defineComposition";
import { instanceOnly } from "../structure/instanceOnly";
import { commandOrActionOf, isCatalogRoute } from "./catalogRoute";
import { outletRoutesOf } from "./outletRoutes";

const { access } = defineComposition({ modules: [], structure: instanceOnly, tenancy: noTenancy });
const routes = outletRoutesOf(access);
const ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";

describe("the outlet", () => {
  // These are public: a client that knows only the host calls them.
  it("has these routes, each running its own action or command", () => {
    const lines = routes.map((route) => `${route.method} ${route.path} ${commandOrActionOf(route)}`);

    expect(lines.toSorted()).toStrictEqual(
      [
        "DELETE /threshold/v1/bindings/:bindingId bindings.revoke",
        "DELETE /threshold/v1/roles/:roleId roles.delete",
        "GET /threshold/v1/bindings bindings.list",
        "GET /threshold/v1/catalog catalog.read",
        "GET /threshold/v1/catalog/ledger catalog.ledger",
        "GET /threshold/v1/keys keys.list",
        "GET /threshold/v1/roles roles.list",
        "POST /threshold/v1/bindings bindings.grant",
        "POST /threshold/v1/catalog/apply catalog.apply",
        "POST /threshold/v1/keys keys.create",
        "POST /threshold/v1/keys/revoke keys.revoke",
        "POST /threshold/v1/ownership/transfer ownership.transfer",
        "POST /threshold/v1/roles roles.create"
      ].toSorted()
    );
  });

  // `defineOutlet` registers each by hand, which the compiler does not prove.
  it("runs every one of the gateway's actions and catalog commands", () => {
    const actions = Object.values(access).flatMap((group) => Object.values(group).map(({ name }) => name));
    const given: readonly string[] = [...actions, ...Object.values(catalogCommands)];

    expect(routes.map(commandOrActionOf).toSorted()).toStrictEqual(given.toSorted());
  });

  it.each([
    { action: access.bindings.revoke, param: "bindingId" },
    { action: access.roles.delete, param: "roleId" }
  ])("gives $action.name the $param of its path", ({ action, param }) => {
    const inputs = routes.flatMap((route) =>
      !isCatalogRoute(route) && route.action === action
        ? [route.input?.({ body: undefined, params: { [param]: ID }, query: {} })]
        : []
    );

    expect(inputs).toStrictEqual([{ [param]: ID }]);
  });
});
