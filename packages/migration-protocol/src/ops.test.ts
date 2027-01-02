import { describe, expect, it } from "vite-plus/test";

import { opSchema } from "./ops";

const LONGEST_KEY = 255;
const create = { definition: "grant", key: "sso", op: "create" } as const;

describe("opSchema", () => {
  it.each([
    { spec: { type: "boolean" }, what: "a boolean grant" },
    { spec: { type: "number", valueType: "integer" }, what: "a number grant without bounds" },
    { spec: { max: 1, min: 0, type: "number", valueType: "decimal" }, what: "a number grant with bounds" },
    { spec: { options: ["email"], type: "enum" }, what: "an enum grant" },
    { spec: { options: ["large"], type: "enumSet" }, what: "an enum set grant" },
    // The engine refuses the contents with an issue code, so the shape lets them through.
    { spec: { options: [], type: "enum" }, what: "an enum grant without options" }
  ])("accepts a create of $what", ({ spec }) => {
    expect(opSchema.parse({ ...create, spec })).toStrictEqual({ ...create, spec });
  });

  it("accepts a key of one character and a description", () => {
    const op = { ...create, description: "Single sign-on", key: "a", spec: { type: "boolean" } };

    expect(opSchema.parse(op)).toStrictEqual(op);
  });

  it.each([
    { op: { ...create, definition: "limit", spec: { type: "boolean" } }, what: "a limit operation" },
    { op: { ...create, definition: "namespace", spec: { type: "boolean" } }, what: "a namespace operation" },
    { op: { ...create, definition: "plan", spec: { type: "boolean" } }, what: "a plan operation" },
    { op: { ...create, op: "delete", spec: { type: "boolean" } }, what: "an unknown grant operation" },
    { op: create, what: "a create without a spec" },
    { op: { ...create, key: "", spec: { type: "boolean" } }, what: "an empty key" },
    { op: { ...create, key: "k".repeat(LONGEST_KEY + 1), spec: { type: "boolean" } }, what: "a key of 256 characters" },
    { op: { ...create, spec: { type: "number" } }, what: "a number without a value type" },
    { op: { ...create, spec: { max: 1, type: "boolean" } }, what: "bounds on a boolean" },
    { op: { ...create, spec: { type: "enum" } }, what: "an enum without options" },
    { op: { ...create, description: "a\u0000b", spec: { type: "boolean" } }, what: "a description with NUL" },
    {
      op: { ...create, description: "a\ud800b", spec: { type: "boolean" } },
      what: "a description with half a surrogate pair"
    },
    { op: { ...create, extra: true, spec: { type: "boolean" } }, what: "an unknown key of the operation" },
    { op: { ...create, spec: { extra: true, type: "boolean" } }, what: "an unknown key of the spec" }
  ])("refuses $what", ({ op }) => {
    expect(opSchema.safeParse(op).success).toBe(false);
  });
});

describe("opSchema for a rename", () => {
  const rename = { definition: "grant", from: "sso", op: "rename", to: "single-sign-on" } as const;

  it("accepts a rename of a grant to a new key", () => {
    expect(opSchema.parse(rename)).toStrictEqual(rename);
  });

  it.each([
    { op: { ...rename, from: "" }, what: "an empty from" },
    { op: { ...rename, to: "k".repeat(LONGEST_KEY + 1) }, what: "a to of 256 characters" },
    { op: { definition: "grant", from: "sso", op: "rename" }, what: "a rename without a to" },
    { op: { ...rename, key: "sso" }, what: "a rename with a key of create" },
    { op: { ...rename, spec: { type: "boolean" } }, what: "a rename with a spec" },
    { op: { ...rename, extra: true }, what: "an unknown key of the rename" }
  ])("refuses $what", ({ op }) => {
    expect(opSchema.safeParse(op).success).toBe(false);
  });
});
