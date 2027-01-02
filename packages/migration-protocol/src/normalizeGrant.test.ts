import { describe, expect, it } from "vite-plus/test";

import type { CatalogGrant } from "./catalog";
import type { GrantSpec } from "./ops";

import { normalizeGrant } from "./normalizeGrant";

describe("normalizeGrant", () => {
  it.each<{ expected: CatalogGrant; spec: GrantSpec; what: string }>([
    { expected: { type: "boolean" }, spec: { type: "boolean" }, what: "a boolean grant" },
    {
      expected: { max: 90, min: 1, type: "number", valueType: "integer" },
      spec: { max: 90, min: 1, type: "number", valueType: "integer" },
      what: "a number grant with both bounds"
    },
    {
      expected: { max: null, min: null, type: "number", valueType: "decimal" },
      spec: { type: "number", valueType: "decimal" },
      what: "a number grant without bounds"
    },
    {
      expected: { options: ["A", "B", "a", "b"], type: "enum" },
      spec: { options: ["b", "A", "a", "B"], type: "enum" },
      what: "an enum grant"
    },
    {
      expected: { options: ["large", "small"], type: "enumSet" },
      spec: { options: ["small", "large"], type: "enumSet" },
      what: "an enum set grant"
    }
  ])("normalizes $what", ({ expected, spec }) => {
    expect(normalizeGrant(spec)).toStrictEqual(expected);
  });

  it("leaves the options of the spec in their order", () => {
    const options = ["small", "large"];

    normalizeGrant({ options, type: "enumSet" });

    expect(options).toStrictEqual(["small", "large"]);
  });
});
