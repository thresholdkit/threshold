import { describe, expect, it } from "vite-plus/test";

import { noTenancy } from "../composition/composition.testUtils";
import { defineThresholdComposition } from "../composition/defineThresholdComposition";
import { instanceOnly } from "../structure/instanceOnly";

const { access, routes } = defineThresholdComposition({ modules: [], structure: instanceOnly, tenancy: noTenancy });
const ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";

describe("the routes of the gateway's own actions", () => {
  it.each([
    { action: access.bindings.revoke, param: "bindingId" },
    { action: access.roles.delete, param: "roleId" }
  ])("gives $action.name the $param of its path", ({ action, param }) => {
    const route = routes.find((candidate) => candidate.action === action);

    expect(route?.input?.({ body: undefined, params: { [param]: ID }, query: {} })).toStrictEqual({ [param]: ID });
  });
});
