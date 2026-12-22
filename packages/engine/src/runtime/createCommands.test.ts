import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { createCommands } from "./createCommands";

describe("createCommands", () => {
  it("maps each name to its dotted command type", () => {
    const catalog = createCommands("catalog", ["apply", "ledger", "read"]);

    expect(catalog).toStrictEqual({ apply: "catalog.apply", ledger: "catalog.ledger", read: "catalog.read" });
    expectTypeOf(catalog.read).toEqualTypeOf<"catalog.read">();
    expectTypeOf(catalog).toEqualTypeOf<{
      readonly apply: "catalog.apply";
      readonly ledger: "catalog.ledger";
      readonly read: "catalog.read";
    }>();
  });

  it("does not compile for a name outside the list", () => {
    const catalog = createCommands("catalog", ["read"]);

    // @ts-expect-error edit is not a catalog command
    expect(catalog.edit).toBeUndefined();
  });
});
