import { componentTenancies } from "@thresholdkit/postgres";
import { describe, expect, it } from "vite-plus/test";

import { instanceOnly } from "../structure/instanceOnly";
import { noTenancy, quotaModule } from "./composition.testUtils";
import { defineComposition } from "./defineComposition";
import { defineModule } from "./defineModule";

describe("defineComposition", () => {
  // A module's migrations write to the gateway's tables, so they run after them.
  it("puts the tracks of the modules that have one after the built-in tracks", () => {
    const LIBRARY_SCHEMA = "library";
    const track = {
      name: "library",
      provider: { getMigrations: async () => ({}) },
      schema: LIBRARY_SCHEMA,
      tenancy: componentTenancies.instance
    };
    const { tracks } = defineComposition({
      modules: [quotaModule, defineModule({ name: "library", scopeKinds: ["instance"], track })],
      structure: instanceOnly,
      tenancy: noTenancy
    });

    expect(tracks.map(({ name }) => name)).toStrictEqual(["engine", "gateway", "library"]);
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
