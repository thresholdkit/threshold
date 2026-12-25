import { describe, expect, it } from "vite-plus/test";

import { defineRouter } from "../routing/defineRouter";
import { instanceOnly } from "../structure/instanceOnly";
import { noTenancy, quotaModule, workspaceModule, workspaceTenancy, workspaces } from "./composition.testUtils";
import { defineThresholdComposition } from "./defineThresholdComposition";
import { defineThresholdModule } from "./defineThresholdModule";

describe("defineThresholdComposition", () => {
  it("refuses a spread copy of a module that lost its routes", () => {
    // The spread keeps the brand and the types still accept the router, so only the load-time check refuses it.
    const copy = { ...workspaceModule, router: defineRouter((router) => router) };

    expect(() =>
      defineThresholdComposition({ modules: [copy], structure: workspaces, tenancy: workspaceTenancy })
    ).toThrow('action "workspaces.create" of module "workspaces" has no route');
  });

  it("refuses a module whose name is widened to a string and is reserved for the gateway", () => {
    // String() widens the literal to `string`, so defineThresholdModule's type check passes this name.
    const name = String("keys");
    const module = defineThresholdModule({ name, scopeKinds: ["instance"] });

    expect(() =>
      defineThresholdComposition({ modules: [module], structure: instanceOnly, tenancy: noTenancy })
    ).toThrow('module name "keys" is reserved for the gateway');
  });

  it("throws on a problem", () => {
    const define = () =>
      defineThresholdComposition({
        modules: [quotaModule, quotaModule],
        structure: instanceOnly,
        tenancy: noTenancy
      });

    expect(define).toThrow(new TypeError('The composition is invalid: more than one module is named "quota".'));
  });
});
