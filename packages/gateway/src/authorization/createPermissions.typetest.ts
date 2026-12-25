import { createCommands } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";
import { z } from "zod";

import type { DefinedModule } from "../composition/definedModule";

import { defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { defineThresholdModule } from "../composition/defineThresholdModule";
import { defineRouter } from "../routing/defineRouter";
import { createPermissions } from "./createPermissions";

const pagePermissions = createPermissions("pages", ["create", "archive"]);

const actions = defineActions({
  actions: {
    create: defineAction({
      class: "management",
      input: z.object({}),
      output: z.object({}),
      policy: { permission: pagePermissions.create },
      run: async () => ok({ output: {} }),
      summary: "A test action."
    })
  },
  commands: createCommands("pages", ["create"])
});

export const pages = defineThresholdModule({
  actions,
  name: "pages",
  permissions: { [pagePermissions.archive]: ["instance"], [pagePermissions.create]: ["instance"] },
  router: defineRouter((router) => router.post("/", actions.create)),
  scopeKinds: ["instance"]
});

// Computed keys keep their literals, so the module declares these two permissions and no other.
expectTypeOf(pages).toEqualTypeOf<
  DefinedModule<"pages", "instance", never, "pages:archive" | "pages:create", "pages.create">
>();
