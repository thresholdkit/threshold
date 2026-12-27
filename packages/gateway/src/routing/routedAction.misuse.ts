// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { createRouterFactory, defineRoutedAction, type RoutedAction } from "@thresholdkit/routes";
import { createCommands } from "@thresholdkit/utilities";
import { z } from "zod";

import { actionClasses } from "../composition/actionClasses";

const pageCommands = createCommands("pages", ["rename"]);

const rename = defineRoutedAction({
  class: actionClasses.management,
  input: z.strictObject({}),
  name: pageCommands.rename,
  output: z.strictObject({})
});

// @ts-expect-error a GET that runs an action of another class than the one the router is bound to
createRouterFactory<RoutedAction, typeof actionClasses.read>()((router) => router.get("/", rename));
