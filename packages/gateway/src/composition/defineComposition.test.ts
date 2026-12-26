import { describe, expect, it } from "vite-plus/test";

import { instanceOnly } from "../structure/instanceOnly";
import { noTenancy, quotaModule } from "./composition.testUtils";
import { defineComposition } from "./defineComposition";
import { defineModule } from "./defineModule";

describe("defineComposition", () => {
  it("refuses a module whose name is widened to a string and is reserved for the gateway", () => {
    // String() widens the literal to `string`, so defineModule's type check passes this name.
    const name = String("keys");
    const module = defineModule({ name, scopeKinds: ["instance"] });

    expect(() => defineComposition({ modules: [module], structure: instanceOnly, tenancy: noTenancy })).toThrow(
      'module name "keys" is reserved for the gateway'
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
