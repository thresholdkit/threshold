import { createCommands } from "@thresholdkit/engine";
import {
  actionClasses,
  defineAction,
  defineActions,
  defineComposition,
  defineModule,
  defineRouter,
  defineTenancy,
  INSTANCE_KIND,
  instanceOnly
} from "@thresholdkit/gateway";
import { ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import type { Threshold } from "../instance/createThreshold";

import { createApp } from "../http/createApp";
import { withDocs } from "./withDocs";

const tenancy = defineTenancy({ schema: z.null() });
const composition = defineComposition({ modules: [], structure: instanceOnly, tenancy });
const pageActions = defineActions({
  actions: {
    list: defineAction({
      class: actionClasses.read,
      input: z.strictObject({}),
      output: z.object({}),
      policy: { list: true },
      run: async () => ok({ output: {} }),
      summary: "Lists the pages."
    })
  },
  commands: createCommands("pages", ["list"])
});
const pages = defineModule({
  actions: pageActions,
  name: "pages",
  router: defineRouter((router) => router.get("/", pageActions.list)),
  scopeKinds: [INSTANCE_KIND]
});
const withPages = defineComposition({ modules: [pages], structure: instanceOnly, tenancy });

const statuses = { notFound: 404, ok: 200 } as const;

// What `withDocs` adds.
const addedPaths = [
  "/threshold/v1/openapi.json",
  "/v1/openapi.json",
  "/docs",
  "/docs/swagger-ui-dist/swagger-ui-bundle.js"
];

const startApp = (given: Threshold["composition"] = composition) =>
  createApp({
    onError: vi.fn(),
    threshold: { act: vi.fn(), apply: vi.fn(), composition: given, ping: vi.fn(), run: vi.fn() }
  });

describe("withDocs", () => {
  it.each(addedPaths)("serves %s, which an app without it does not", async (path) => {
    const [added, without] = await Promise.all([
      withDocs(startApp(withPages), { composition: withPages }).request(path),
      startApp(withPages).request(path)
    ]);

    expect(added.status).toBe(statuses.ok);
    expect(without.status).toBe(statuses.notFound);
  });

  it("has no document of the modules without a route", async () => {
    const response = await withDocs(startApp(), { composition }).request("/v1/openapi.json");

    expect(response.status).toBe(statuses.notFound);
  });

  it("answers /docs with a page", async () => {
    const response = await withDocs(startApp(), { composition }).request("/docs");

    expect(response.headers.get("Content-Type")).toContain("text/html");
  });
});
