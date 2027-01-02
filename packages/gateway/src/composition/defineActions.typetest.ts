import { failureStatuses } from "@thresholdkit/routes";
import { nook, ok, createCommands } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";
import { z } from "zod";

import type { DefinedModule } from "./definedModule";

import { createPermissions } from "../authorization/createPermissions";
import { defineErrors } from "../errors/defineErrors";
import { actionClasses } from "./actionClasses";
import { listPages } from "./composition.testUtils";
import { createRouter } from "./createRouter";
import { actionErrors, defineAction } from "./defineAction";
import { defineActions } from "./defineActions";
import { defineModule } from "./defineModule";

const pageCommands = createCommands("pages", ["create", "list"]);
const pagePermissions = createPermissions("pages", ["create"]);

const createPage = defineAction({
  class: actionClasses.management,
  input: z.object({}),
  output: z.object({}),
  policy: { permission: pagePermissions.create },
  run: async () => ok({ output: {} }),
  summary: "A test action."
});

const actions = defineActions({ actions: { create: createPage, list: listPages }, commands: pageCommands });

expectTypeOf<keyof typeof actions>().toEqualTypeOf<"create" | "list">();
expectTypeOf(actions.create.name).toEqualTypeOf<"pages.create">();
expectTypeOf(actions.list).toEqualTypeOf<Readonly<{ name: "pages.list" }> & typeof listPages>();

// An action keeps the types of its input and output.
expectTypeOf<z.input<typeof actions.list.input>>().toEqualTypeOf<{ page: number }>();
expectTypeOf<z.output<typeof actions.list.output>>().toEqualTypeOf<string[]>();

const pageQuery = z.object({ page: z.coerce.number() });

export const pages = defineModule({
  actions,
  name: "pages",
  permissions: { [pagePermissions.create]: ["instance"] },
  router: createRouter((router) => router.post("/", actions.create).get("/", actions.list, { query: pageQuery })),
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
      class: actionClasses.management,
      input: z.object({}),
      output: z.object({}),
      policy: { permission: pagePermissions.create },
      run: async () => ok({ output: {} }),
      summary: "A test action."
    }),
    list: listPages
  },
  commands: pageCommands
});

export const inPlace = defineModule({
  actions: inPlaceActions,
  name: "pages",
  permissions: { [pagePermissions.create]: ["instance"] },
  router: createRouter((router) =>
    router.post("/", inPlaceActions.create).get("/", inPlaceActions.list, { query: pageQuery })
  ),
  scopeKinds: ["instance"]
});

// Actions written in place whose policy names no permission need none from the module.
const withoutPermission = defineActions({
  actions: {
    create: defineAction({
      class: actionClasses.management,
      input: z.object({}),
      output: z.object({}),
      policy: { owner: true },
      run: async () => ok({ output: {} }),
      summary: "A test action."
    }),
    list: defineAction({
      class: actionClasses.read,
      input: z.object({}),
      output: z.object({}),
      policy: { list: true },
      run: async () => ok({ output: {} }),
      summary: "A test action."
    })
  },
  commands: pageCommands
});

export const inPlaceWithoutPermission = defineModule({
  actions: withoutPermission,
  name: "pages",
  router: createRouter((router) => router.post("/", withoutPermission.create).get("/", withoutPermission.list)),
  scopeKinds: ["instance"]
});

const pageErrors = defineErrors({
  pageGone: { code: "page_gone", status: failureStatuses.gone, summary: "The page was removed." }
});

// A declared code, and `invalid_input`, which no action lists.
export const failing = defineAction({
  class: actionClasses.read,
  errors: [pageErrors.pageGone],
  input: z.object({ page: z.number() }),
  output: z.object({}),
  policy: { list: true },
  run: async ({ input }) =>
    input.page === 0 ? nook({ code: actionErrors.invalidInput.code }) : nook({ code: pageErrors.pageGone.code }),
  summary: "A test action."
});

// A code keeps its literal type.
expectTypeOf(pageErrors.pageGone.code).toEqualTypeOf<"page_gone">();
