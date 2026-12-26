import { createCommands } from "@thresholdkit/engine";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { apiVersions } from "../routing/composedRoutes";
import { defineRouter } from "../routing/defineRouter";
import { instanceOnly } from "../structure/instanceOnly";
import {
  noTenancy,
  quotaModule,
  workspaceModule,
  workspaceTenancy,
  workspaces,
  listPages
} from "./composition.testUtils";
import { defineActions } from "./defineActions";
import { defineComposition } from "./defineComposition";
import { defineModule } from "./defineModule";

describe("defineComposition", () => {
  it("refuses a spread copy of a module that lost its routes", () => {
    // The spread keeps the brand and the types still accept the router, so only the load-time check refuses it.
    const copy = { ...workspaceModule, router: defineRouter((router) => router) };

    expect(() => defineComposition({ modules: [copy], structure: workspaces, tenancy: workspaceTenancy })).toThrow(
      'action "workspaces.create" of module "workspaces" has no route'
    );
  });

  it("refuses a module whose name is widened to a string and is reserved for the gateway", () => {
    // String() widens the literal to `string`, so defineModule's type check passes this name.
    const name = String("keys");
    const module = defineModule({ name, scopeKinds: ["instance"] });

    expect(() => defineComposition({ modules: [module], structure: instanceOnly, tenancy: noTenancy })).toThrow(
      'module name "keys" is reserved for the gateway'
    );
  });

  it("refuses a module on a built-in path", () => {
    // Widened as above, so that only the load-time checks can refuse the name.
    const name = String("keys");
    const actions = defineActions({ actions: { list: listPages }, commands: createCommands("pages", ["list"]) });
    const module = defineModule({
      actions,
      name,
      router: defineRouter((router) => router.get("/", actions.list, { query: z.object({ page: z.coerce.number() }) })),
      scopeKinds: ["instance"]
    });

    expect(() => defineComposition({ modules: [module], structure: instanceOnly, tenancy: noTenancy })).toThrow(
      `more than one route is declared for "GET /${apiVersions[0]}/keys"`
    );
  });

  it("throws on a problem", () => {
    const define = () =>
      defineComposition({
        modules: [quotaModule, quotaModule],
        structure: instanceOnly,
        tenancy: noTenancy
      });

    expect(define).toThrow(new TypeError('The composition is invalid: more than one module is named "quota".'));
  });
});
