import { createCommands } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";
import { z } from "zod";

import { defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";

const listed = z.object({ ids: z.array(z.string()) });

const createNamed = () =>
  defineAction({
    class: "management",
    input: z.strictObject({ name: z.string() }),
    output: z.object({ id: z.string() }),
    policy: { list: true },
    run: async ({ input }) => ok({ output: { id: input.name } }),
    summary: "A test action."
  });

const listPageIds = defineAction({
  class: "read",
  input: z.strictObject({ page: z.number() }),
  output: listed,
  policy: { list: true },
  run: async () => ok({ output: { ids: [] } }),
  summary: "A test action."
});

export const pageActions = defineActions({
  actions: {
    create: createNamed(),
    list: listPageIds
  },
  commands: createCommands("pages", ["create", "list"])
});

export const boardActions = defineActions({
  actions: { create: createNamed() },
  commands: createCommands("boards", ["create"])
});
