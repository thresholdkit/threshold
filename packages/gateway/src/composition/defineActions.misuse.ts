import { createCommands } from "@thresholdkit/engine";

import { createWorkspace, listPages } from "./composition.testUtils";
import { defineActions } from "./defineActions";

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
