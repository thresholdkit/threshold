// What a client that knows only the host can rely on: every route of the outlet.
import { createCommands } from "@thresholdkit/engine";
import {
  actionClasses,
  commandOrActionOf,
  defineAction,
  defineActions,
  defineComposition,
  defineModule,
  defineRouter,
  defineTenancy,
  INSTANCE_KIND,
  instanceOnly,
  outletRoutesOf
} from "@thresholdkit/gateway";
import { nook, ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import type { Threshold } from "../instance/createThreshold";

import { createApp } from "./createApp";

const tenancy = defineTenancy({ schema: z.null() });
const composition = defineComposition({ modules: [], structure: instanceOnly, tenancy });
const doorKeyActions = defineActions({
  actions: {
    list: defineAction({
      class: actionClasses.read,
      input: z.strictObject({}),
      output: z.object({}),
      policy: { list: true },
      run: async () => ok({ output: {} }),
      summary: "Lists the keys of the doors."
    })
  },
  commands: createCommands("door-keys", ["list"])
});
const doorKeys = defineModule({
  actions: doorKeyActions,
  name: "keys",
  router: defineRouter((router) => router.get("/", doorKeyActions.list)),
  scopeKinds: [INSTANCE_KIND]
});
const ID = "0190a3c1-5b7e-4c3d-9f21-8a6b4d2e1f00";

// Stands for the Door: it says what it was asked to run, and refuses it.
const startApp = (given: Threshold["composition"] = composition) => {
  const asked: string[] = [];
  const refuse = (action: string) => {
    asked.push(action);

    return nook({ code: "unauthenticated" as const });
  };
  const app = createApp({
    onError: vi.fn(),
    threshold: {
      act: async ({ action }) => refuse(action),
      apply: async () => refuse("catalog.apply"),
      composition: given,
      ping: vi.fn(),
      run: async ({ action }: Parameters<Threshold["run"]>[0]) => refuse(action)
    }
  });

  return { app, asked };
};

describe("the outlet", () => {
  it.each(
    outletRoutesOf(composition.access).map((route) => ({
      method: route.method,
      path: route.path,
      runs: commandOrActionOf(route)
    }))
  )("runs $runs at $method $path", async ({ method, path, runs }) => {
    const { app, asked } = startApp();
    await app.request(path.replace(/:\w+/u, ID), { method });

    expect(asked).toStrictEqual([runs]);
  });

  it("shares no path with a module that has the name of a group of it", async () => {
    const { app, asked } = startApp(defineComposition({ modules: [doorKeys], structure: instanceOnly, tenancy }));
    await app.request("/v1/keys");
    await app.request("/threshold/v1/keys");

    expect(asked).toStrictEqual(["door-keys.list", "keys.list"]);
  });
});
