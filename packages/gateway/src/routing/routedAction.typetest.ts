import { createRouterFactory, defineRoutedAction } from "@thresholdkit/routes";
import { createCommands } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";
import { z } from "zod";

import { actionClasses } from "../composition/actionClasses";

const pageCommands = createCommands("pages", ["rename"]);

const rename = defineRoutedAction({
  class: actionClasses.management,
  input: z.strictObject({}),
  name: pageCommands.rename,
  output: z.strictObject({}),
  summary: "Renames a page."
});

// The class and the name are the ones that the helpers give, not any text, and what the caller's kind of action holds
// beside what a router reads is still there.
expectTypeOf(rename.class).toEqualTypeOf<"management">();
expectTypeOf(rename.name).toEqualTypeOf<"pages.rename">();
expectTypeOf(rename.summary).toEqualTypeOf<"Renames a page.">();

createRouterFactory()((router) => router.post("/", rename));
