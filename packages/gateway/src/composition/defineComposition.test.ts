import { describe, expect, it } from "vite-plus/test";

import { instanceOnly } from "../structure/instanceOnly";
import { noTenancy, quotaModule } from "./composition.testUtils";
import { defineComposition } from "./defineComposition";

describe("defineComposition", () => {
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
