import { createCommands } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { defineRouter } from "../routing/defineRouter";
import { instanceOnly } from "../structure/instanceOnly";
import {
  noTenancy,
  ownerStore,
  quotaModule,
  regionModule,
  regionTenancy,
  regions,
  workspaceModule,
  workspaceTenancy,
  workspaces
} from "./composition.testUtils";
import { defineAction } from "./defineAction";
import { defineActions } from "./defineActions";
import { type Composition, defineThresholdComposition } from "./defineThresholdComposition";
import { defineThresholdModule } from "./defineThresholdModule";

// The type a server takes, whatever the tenant type and the scope kinds.
const moduleNamesOf = <TenantRef, Kind extends string>({ modules }: Composition<TenantRef, Kind>) =>
  modules.map(({ name }) => name);

describe("defineThresholdComposition", () => {
  it("returns the declared parts", () => {
    const modules = [quotaModule] as const;

    const composition = defineThresholdComposition({ modules, structure: instanceOnly, tenancy: noTenancy });

    expect(composition.modules).toBe(modules);
    expect(composition.structure).toBe(instanceOnly);
    expect(composition.tenancy).toBe(noTenancy);
  });

  it("accepts structures with no, one and two kinds beside the instance", () => {
    const none = defineThresholdComposition({ modules: [], structure: instanceOnly, tenancy: noTenancy });
    const one = defineThresholdComposition({
      modules: [workspaceModule, quotaModule],
      structure: workspaces,
      tenancy: workspaceTenancy
    });
    const two = defineThresholdComposition({ modules: [regionModule], structure: regions, tenancy: regionTenancy });

    expect([moduleNamesOf(none), moduleNamesOf(one), moduleNamesOf(two)]).toStrictEqual([
      [],
      ["workspaces", "quota"],
      ["regions"]
    ]);
  });

  it("accepts a module without owners, declared apart or in place", () => {
    const declared = defineThresholdModule({ name: "quota", scopeKinds: ["instance"] });

    const apart = defineThresholdComposition({ modules: [declared], structure: instanceOnly, tenancy: noTenancy });
    const inPlace = defineThresholdComposition({
      modules: [defineThresholdModule({ name: "quota", scopeKinds: ["instance"] })],
      structure: instanceOnly,
      tenancy: noTenancy
    });

    expect([moduleNamesOf(apart), moduleNamesOf(inPlace)]).toStrictEqual([["quota"], ["quota"]]);
  });

  it("accepts a module with owners and permissions declared in place", () => {
    const composition = defineThresholdComposition({
      modules: [
        defineThresholdModule({
          name: "w",
          owners: { workspace: ownerStore },
          permissions: { "w:do": ["workspace"] },
          scopeKinds: ["instance", "workspace"]
        })
      ],
      structure: workspaces,
      tenancy: workspaceTenancy
    });

    expect(moduleNamesOf(composition)).toStrictEqual(["w"]);
  });

  it("accepts an action that asks for a built-in permission", () => {
    const action = defineAction({
      class: "read",
      input: z.null(),
      output: z.null(),
      policy: { permission: "keys:manage" },
      run: async () => ok({ output: null }),
      summary: "A test action."
    });

    const declared = defineActions({ actions: { keys: action }, commands: createCommands("x", ["keys"]) });
    const { actions } = defineThresholdModule({
      actions: declared,
      name: "x",
      router: defineRouter((router) => router.post("/", declared.keys)),
      scopeKinds: ["instance"]
    });

    expect(actions).toStrictEqual({ keys: { ...action, name: "x.keys" } });
  });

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
