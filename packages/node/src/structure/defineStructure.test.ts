import { describe, expect, it } from "vite-plus/test";

import { createThreshold } from "../client/createThreshold";
import { defineStructure } from "./defineStructure";

const structure = defineStructure({
  grants: { 123: { type: "boolean" }, "456": { options: ["a"], type: "enum" }, sso: { type: "boolean" } },
  version: null
});

describe("defineStructure", () => {
  it.each([
    { key: "123", type: "boolean" },
    { key: "456", type: "enum" },
    { key: "sso", type: "boolean" }
  ] as const)("names the grant $key for a client", ({ key, type }) => {
    expect(createThreshold({ host: "http://localhost:3000", key: "key", structure }).grant(key)).toMatchObject({
      key,
      type
    });
  });
});
