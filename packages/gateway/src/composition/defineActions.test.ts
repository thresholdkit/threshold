import { createCommands } from "@thresholdkit/engine";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { createWorkspace, listPages } from "./composition.testUtils";
import { defineActions } from "./defineActions";

describe("defineActions", () => {
  const actions = defineActions({
    actions: { create: createWorkspace, list: listPages },
    commands: createCommands("pages", ["create", "list"])
  });

  it("keeps each action under its short name, with the full name of its command", () => {
    expect(actions).toStrictEqual({
      create: { ...createWorkspace, name: "pages.create" },
      list: { ...listPages, name: "pages.list" }
    });
  });

  it("keeps the type of each action", () => {
    expectTypeOf(actions.create).toEqualTypeOf<typeof createWorkspace & { readonly name: "pages.create" }>();
    expectTypeOf(actions.list.name).toEqualTypeOf<"pages.list">();
  });
});
