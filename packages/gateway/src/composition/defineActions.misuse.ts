import { createCommands } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";
import { z } from "zod";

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

const pages = defineActions({ actions: { create: createWorkspace, list: listPages }, commands: pageCommands });

// @ts-expect-error there is no such action
export const unknown = pages["pages.delete"];

const archive = defineAction({
  class: "management",
  input: z.object({}),
  output: z.object({}),
  policy: { permission: "pages:archive" },
  run: async () => ok({ output: {} })
});
const archiving = defineActions({ actions: { create: archive, list: listPages }, commands: pageCommands });

// @ts-expect-error no field of the module declares "pages:archive"
defineThresholdModule({ actions: archiving, name: "pages", scopeKinds: ["instance"] });
defineThresholdModule({
  // @ts-expect-error the module declares another permission
  actions: archiving,
  name: "pages",
  permissions: { "pages:create": ["instance"] },
  scopeKinds: ["instance"]
});
defineThresholdModule({
  // @ts-expect-error no field of the module declares "pages:archive", with the set written in place
  actions: defineActions({
    actions: { create: archive, list: listPages },
    commands: pageCommands
  }),
  name: "pages",
  scopeKinds: ["instance"]
});

defineThresholdModule({
  actions: pages,
  name: "pages",
  permissions: { "workspaces:create": ["instance"] },
  // @ts-expect-error a route to an action that the set does not have
  routes: [{ action: "pages.delete", method: "POST", path: "/v1/pages" }],
  scopeKinds: ["instance"]
});

const reserved = defineActions({ actions: { list: listPages }, commands: createCommands("catalog", ["list"]) });

// @ts-expect-error a reserved action prefix
defineThresholdModule({ actions: reserved, name: "pages", scopeKinds: ["instance"] });
