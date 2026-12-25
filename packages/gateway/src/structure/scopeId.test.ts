import { describe, expect, it } from "vite-plus/test";

import { scopeKeyOf } from "./scopeId";

describe("scopeKeyOf", () => {
  // Access is kept under this key, so two scopes with one key would share a caller's rights.
  it("keeps two scopes apart whose kind and id join to the same text", () => {
    expect(scopeKeyOf({ id: "c", kind: "a:b" })).not.toBe(scopeKeyOf({ id: "b:c", kind: "a" }));
  });
});
