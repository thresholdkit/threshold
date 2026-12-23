import { createCommands } from "@thresholdkit/engine";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { createWorkspace, listPages } from "./composition.testUtils";
import { defineActions } from "./defineActions";

describe("defineActions", () => {
  const actions = defineActions({
    actions: { create: createWorkspace, list: listPages },
    commands: createCommands("pages", ["create", "list"])
  });

  it("puts each action under the name of its command", () => {
    expect(actions).toStrictEqual({ "pages.create": createWorkspace, "pages.list": listPages });
  });

  it("keeps the type of each action", () => {
    expectTypeOf(actions["pages.create"]).toEqualTypeOf(createWorkspace);
    expectTypeOf(actions["pages.list"]).toEqualTypeOf(listPages);
  });
});
