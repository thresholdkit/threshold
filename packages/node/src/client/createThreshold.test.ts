import { describe, expect, it } from "vite-plus/test";

import type { Structure } from "../structure/structure";

import { structure } from "../testing/sampleStructure.testUtils";
import { createThreshold } from "./createThreshold";
import { ThresholdError } from "./thresholdError";

// A wide structure type takes any name, as a caller in plain JavaScript can.
const connection = { host: "http://localhost:3000", key: "key" };
const untyped = createThreshold<Structure>({ ...connection, structure });

describe("createThreshold", () => {
  it.each([
    { key: "sso", type: "boolean" },
    { key: "history-days", type: "number" },
    { key: "constructor", type: "boolean" },
    { key: "__proto__", type: "boolean" }
  ])("refers to the grant $key of the structure", ({ key, type }) => {
    const reference = untyped.grant(key);

    expect({ key: reference.key, type: reference.type }).toStrictEqual({ key, type });
  });

  it.each(["unknown", "constructor", "toString", "__proto__"])(
    "an unknown name throws in plain JavaScript: %s",
    (key) => {
      const empty = createThreshold<Structure>({ ...connection, structure: { grants: {}, version: null } });
      const named = () => empty.grant(key);

      expect(named).toThrow(ThresholdError);
      expect(named).toThrow(
        expect.objectContaining({ code: "unknown_grant", message: `The structure has no grant "${key}".` })
      );
    }
  );
});
