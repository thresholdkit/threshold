import { failureStatuses } from "@thresholdkit/routes";
import { nook, ok, createCommands } from "@thresholdkit/utilities";
import { z } from "zod";

import { createPermissions } from "../authorization/createPermissions";
import { type ActionError, defineErrors } from "../errors/defineErrors";
import { gateErrors } from "../requests/gateErrors";
import { actionClasses } from "./actionClasses";
import { createWorkspace, listPages } from "./composition.testUtils";
import { createRouter } from "./createRouter";
import { defineAction } from "./defineAction";
import { defineActions } from "./defineActions";
import { defineModule } from "./defineModule";

const pageCommands = createCommands("pages", ["create", "list"]);
const pagePermissions = createPermissions("pages", ["create"]);

// @ts-expect-error the command "list" has no action
export const missing = defineActions({ actions: { create: createWorkspace }, commands: pageCommands });

export const extra = defineActions({
  // @ts-expect-error there is no command for "archive"
  actions: { archive: listPages, create: createWorkspace, list: listPages },
  commands: pageCommands
});

// @ts-expect-error an action says what it does
defineAction({
  class: actionClasses.read,
  input: z.object({}),
  output: z.object({}),
  policy: { list: true },
  run: async () => ok({ output: {} })
});

const pages = defineActions({ actions: { create: createWorkspace, list: listPages }, commands: pageCommands });

// @ts-expect-error there is no such action
export const unknown = pages.delete;

const archive = defineAction({
  class: actionClasses.management,
  input: z.object({}),
  output: z.object({}),
  policy: { permission: "pages:archive" },
  run: async () => ok({ output: {} }),
  summary: "A test action."
});
const archiving = defineActions({ actions: { create: archive, list: listPages }, commands: pageCommands });

const pageQuery = z.object({ page: z.coerce.number() });
const router = createRouter((router) =>
  router.post("/", archiving.create).get("/", archiving.list, { query: pageQuery })
);

// @ts-expect-error no field of the module declares "pages:archive"
defineModule({ actions: archiving, name: "pages", router, scopeKinds: ["instance"] });
defineModule({
  // @ts-expect-error the module declares another permission
  actions: archiving,
  name: "pages",
  permissions: { [pagePermissions.create]: ["instance"] },
  router,
  scopeKinds: ["instance"]
});
defineModule({
  // @ts-expect-error no field of the module declares "pages:archive", with the set written in place
  actions: defineActions({
    actions: { create: archive, list: listPages },
    commands: pageCommands
  }),
  name: "pages",
  router,
  scopeKinds: ["instance"]
});

const reserved = defineActions({ actions: { list: listPages }, commands: createCommands("catalog", ["list"]) });

const reservedRouter = createRouter((router) => router.get("/", reserved.list, { query: pageQuery }));

// @ts-expect-error a reserved action prefix
defineModule({ actions: reserved, name: "pages", router: reservedRouter, scopeKinds: ["instance"] });

const pageErrors = defineErrors({
  pageGone: { code: "page_gone", status: failureStatuses.gone, summary: "The page was removed." }
});
const failing = {
  class: actionClasses.read,
  input: z.object({}),
  output: z.object({}),
  policy: { list: true }
} as const;

defineAction({
  ...failing,
  errors: [pageErrors.pageGone],
  // @ts-expect-error a code that the action does not declare
  run: async () => nook({ code: "page_moved" }),
  summary: "A test action."
});

defineAction({
  ...failing,
  // @ts-expect-error an action without errors returns none of its own
  run: async () => nook({ code: pageErrors.pageGone.code }),
  summary: "A test action."
});

declare const anyErrors: ReadonlyArray<ActionError>;
declare const enabled: boolean;

defineAction({
  ...failing,
  // @ts-expect-error a list whose codes are any text would let `run` return any code
  errors: anyErrors,
  run: async () => nook({ code: "page_moved" }),
  summary: "A test action."
});

defineAction({
  ...failing,
  // @ts-expect-error a list that one branch leaves undefined declares nothing there
  errors: enabled ? pageErrors.all() : undefined,
  run: async () => nook({ code: pageErrors.pageGone.code }),
  summary: "A test action."
});

// @ts-expect-error a list that one branch leaves out declares nothing there
defineAction({
  ...failing,
  ...(enabled ? { errors: pageErrors.all() } : {}),
  run: async () => nook({ code: pageErrors.pageGone.code }),
  summary: "A test action."
});

defineAction({
  ...failing,
  // @ts-expect-error a status that only the gate and HTTP answer with
  errors: [gateErrors.unauthenticated],
  run: async () => ok({ output: {} }),
  summary: "A test action."
});

// @ts-expect-error `defineErrors` takes no status that only the gate and HTTP answer with
defineErrors({ broken: { code: "broken", status: 500, summary: "Broken." } });

const answeredAsSuccess = { code: "page_fine", status: 200, summary: "Fine." };

defineAction({
  ...failing,
  // @ts-expect-error a status outside failureStatuses, on an error built apart
  errors: [answeredAsSuccess],
  run: async () => ok({ output: {} }),
  summary: "A test action."
});
defineActions({
  actions: {
    // @ts-expect-error a status outside failureStatuses, on an action that `defineAction` did not make
    create: { ...createWorkspace, errors: [answeredAsSuccess] },
    list: listPages
  },
  commands: pageCommands
});

declare const someName: string;
const loose = defineAction({
  ...failing,
  policy: { permission: someName },
  run: async () => ok({ output: {} }),
  summary: "x"
});
const looseActions = defineActions({ actions: { create: loose, list: listPages }, commands: pageCommands });
const looseRouter = createRouter((router) =>
  router.post("/", looseActions.create).get("/", looseActions.list, { query: pageQuery })
);

defineModule({
  // @ts-expect-error a permission typed as `string`, beside declared ones
  actions: looseActions,
  name: "pages",
  permissions: { [pagePermissions.create]: ["instance"] },
  router: looseRouter,
  scopeKinds: ["instance"]
});
