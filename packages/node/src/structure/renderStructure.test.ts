import { describe, expect, it } from "vite-plus/test";

import { sampleCatalog } from "../testing/sampleCatalog.testUtils";
import { structure } from "../testing/sampleStructure.testUtils";
import { renderStructure } from "./renderStructure";

describe("renderStructure", () => {
  // The snapshot is a committed module, so the linter and the type checker read what is rendered.
  it("renders the committed sample module", async () => {
    await expect(renderStructure(sampleCatalog)).toMatchFileSnapshot("../testing/sampleStructure.testUtils.ts");
  });

  it("renders a module that holds the catalog's grants", () => {
    // Entries, because an own `constructor` key confuses the equality of whole objects.
    expect(new Map(Object.entries(structure.grants))).toStrictEqual(new Map(Object.entries(sampleCatalog.grants)));
    expect(structure.version).toBe(sampleCatalog.version);
  });

  it("renders the same text for grants in any order", () => {
    const grants = Object.fromEntries(Object.entries(sampleCatalog.grants).toReversed());

    expect(renderStructure({ grants, version: sampleCatalog.version })).toBe(renderStructure(sampleCatalog));
  });

  it("renders a catalog without grants", () => {
    expect(renderStructure({ grants: {}, version: null })).toMatchInlineSnapshot(`
      "export const structure = {
        grants: {},
        version: null
      } as const;
      "
    `);
  });

  it("a key or option with quotes stays text", () => {
    const grants = { 'a"b\\c\u2028d': { options: ['x", "y', "z\\"], type: "enum" as const } };

    expect(renderStructure({ grants, version: 1 })).toContain(
      '"a\\"b\\\\c\u2028d": { options: ["x\\", \\"y", "z\\\\"], type: "enum" }'
    );
  });
});
