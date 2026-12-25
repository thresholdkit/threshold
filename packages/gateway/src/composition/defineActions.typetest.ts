import { createCommands } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";
import { z } from "zod";

import type { DefinedModule } from "./definedModule";

import { defineRouter } from "../routing/defineRouter";
import { listPages } from "./composition.testUtils";
import { defineAction } from "./defineAction";
import { defineActions } from "./defineActions";
import { defineThresholdModule } from "./defineThresholdModule";

const pageCommands = createCommands("pages", ["create", "list"]);

const createPage = defineAction({
  class: "management",
  input: z.object({}),
  output: z.object({}),
  policy: { permission: "pages:create" },
  run: async () => ok({ output: {} }),
  summary: "A test action."
});

const actions = defineActions({ actions: { create: createPage, list: listPages }, commands: pageCommands });

expectTypeOf<keyof typeof actions>().toEqualTypeOf<"create" | "list">();
expectTypeOf(actions.create.name).toEqualTypeOf<"pages.create">();
expectTypeOf(actions.list).toEqualTypeOf<typeof listPages & { readonly name: "pages.list" }>();

// An action keeps the types of its input and output.
expectTypeOf<z.input<typeof actions.list.input>>().toEqualTypeOf<{ page: number }>();
expectTypeOf<z.output<typeof actions.list.output>>().toEqualTypeOf<string[]>();

const pageQuery = z.object({ page: z.coerce.number() });

export const pages = defineThresholdModule({
  actions,
  name: "pages",
  permissions: { "pages:create": ["instance"] },
  router: defineRouter((router) => router.post("/", actions.create).get("/", actions.list, { query: pageQuery })),
  scopeKinds: ["instance"]
});

// The module knows each action by its full name.
expectTypeOf(pages).toEqualTypeOf<
  DefinedModule<"pages", "instance", never, "pages:create", "pages.create" | "pages.list">
>();

// An action written in place keeps the permission its policy names.
const inPlaceActions = defineActions({
  actions: {
    create: defineAction({
      class: "management",
      input: z.object({}),
      output: z.object({}),
      policy: { permission: "pages:create" },
      run: async () => ok({ output: {} }),
      summary: "A test action."
    }),
    list: listPages
  },
  commands: pageCommands
});

export const inPlace = defineThresholdModule({
  actions: inPlaceActions,
  name: "pages",
  permissions: { "pages:create": ["instance"] },
  router: defineRouter((router) =>
    router.post("/", inPlaceActions.create).get("/", inPlaceActions.list, { query: pageQuery })
  ),
  scopeKinds: ["instance"]
});

// Actions written in place whose policy names no permission need none from the module.
const withoutPermission = defineActions({
  actions: {
    create: defineAction({
      class: "management",
      input: z.object({}),
      output: z.object({}),
      policy: { owner: true },
      run: async () => ok({ output: {} }),
      summary: "A test action."
    }),
    list: defineAction({
      class: "read",
      input: z.object({}),
      output: z.object({}),
      policy: { list: true },
      run: async () => ok({ output: {} }),
      summary: "A test action."
    })
  },
  commands: pageCommands
});

export const inPlaceWithoutPermission = defineThresholdModule({
  actions: withoutPermission,
  name: "pages",
  router: defineRouter((router) => router.post("/", withoutPermission.create).get("/", withoutPermission.list)),
  scopeKinds: ["instance"]
});
