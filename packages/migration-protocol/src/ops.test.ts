import { describe, expect, it } from "vite-plus/test";

import { opSchema } from "./ops";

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
});
