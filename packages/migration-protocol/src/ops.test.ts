import { describe, expect, it } from "vite-plus/test";

import { opSchema } from "./ops";

const DEEPEST_ACCEPTED = 64;
const FAR_TOO_DEEP = 20_000;

// An op whose own object is the first level, with objects or arrays inside it down to `levels`.
const opOfDepth = ({ levels, wrap }: { levels: number; wrap: (inner: unknown) => unknown }) => ({
  body: Array.from({ length: levels - 2 }).reduce<unknown>(wrap, wrap(null)),
  definition: "plan",
  op: "create"
});

const shapes = [
  ["objects", (inner: unknown) => ({ inner })],
  ["arrays", (inner: unknown) => [inner]]
] as const;

describe("opSchema", () => {
  it.each([
    ["grant", "create"],
    ["grant", "rename"],
    ["limit", "create"],
    ["limit", "rename"],
    ["namespace", "create"],
    ["namespace", "edit"],
    ["namespace", "rename"],
    ["plan", "create"]
  ])("accepts %s.%s", (definition, op) => {
    expect(opSchema.safeParse({ definition, op }).success).toBe(true);
  });

  it.each([
    ["grant", "edit"],
    ["limit", "edit"],
    ["plan", "edit"],
    ["plan", "rename"],
    ["role", "create"]
  ])("rejects %s.%s", (definition, op) => {
    expect(opSchema.safeParse({ definition, op }).success).toBe(false);
  });

  it("keeps extra body keys", () => {
    const op = { definition: "grant", key: "sso", op: "create" };

    expect(opSchema.parse(op)).toStrictEqual(op);
  });

  it.each(shapes)("accepts a body of %s nested to the limit", (_shape, wrap) => {
    expect(opSchema.safeParse(opOfDepth({ levels: DEEPEST_ACCEPTED, wrap })).success).toBe(true);
  });

  it.each(shapes)("refuses a body of %s nested one level past the limit", (_shape, wrap) => {
    expect(opSchema.safeParse(opOfDepth({ levels: DEEPEST_ACCEPTED + 1, wrap })).success).toBe(false);
  });

  it.each(shapes)("refuses a body of %s nested far past the limit, without overflowing", (_shape, wrap) => {
    expect(opSchema.safeParse(opOfDepth({ levels: FAR_TOO_DEEP, wrap })).success).toBe(false);
  });
});
