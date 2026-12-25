import { createCommands } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";
import { z } from "zod";

import { defineRouter } from "../routing/defineRouter";
import { createWorkspace, listPages } from "./composition.testUtils";
import { defineAction } from "./defineAction";
import { defineActions } from "./defineActions";
import { defineThresholdModule } from "./defineThresholdModule";

const pageCommands = createCommands("pages", ["create", "list"]);

// @ts-expect-error the command "list" has no action
export const missing = defineActions({ actions: { create: createWorkspace }, commands: pageCommands });

export const extra = defineActions({
  // @ts-expect-error there is no command for "archive"
  actions: { archive: listPages, create: createWorkspace, list: listPages },
  commands: pageCommands
});

// @ts-expect-error an action says what it does
defineAction({
  class: "read",
  input: z.object({}),
  output: z.object({}),
  policy: { list: true },
  run: async () => ok({ output: {} })
});

const pages = defineActions({ actions: { create: createWorkspace, list: listPages }, commands: pageCommands });

// @ts-expect-error there is no such action
export const unknown = pages.delete;

const archive = defineAction({
  class: "management",
  input: z.object({}),
  output: z.object({}),
  policy: { permission: "pages:archive" },
  run: async () => ok({ output: {} }),
  summary: "A test action."
});
const archiving = defineActions({ actions: { create: archive, list: listPages }, commands: pageCommands });

const pageQuery = z.object({ page: z.coerce.number() });
const router = defineRouter((router) =>
  router.post("/", archiving.create).get("/", archiving.list, { query: pageQuery })
);

// @ts-expect-error no field of the module declares "pages:archive"
defineThresholdModule({ actions: archiving, name: "pages", router, scopeKinds: ["instance"] });
defineThresholdModule({
  // @ts-expect-error the module declares another permission
  actions: archiving,
  name: "pages",
  permissions: { "pages:create": ["instance"] },
  router,
  scopeKinds: ["instance"]
});
defineThresholdModule({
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

const reservedRouter = defineRouter((router) => router.get("/", reserved.list, { query: pageQuery }));

// @ts-expect-error a reserved action prefix
defineThresholdModule({ actions: reserved, name: "pages", router: reservedRouter, scopeKinds: ["instance"] });
