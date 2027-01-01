import {
  actionClasses,
  defineAction,
  defineActions,
  defineComposition,
  defineModule,
  createRouter,
  defineTenancy,
  INSTANCE_KIND,
  instanceOnly
} from "@thresholdkit/gateway";
import { ok, createCommands } from "@thresholdkit/utilities";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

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
  router: createRouter((router) => router.get("/", pageActions.list)),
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

describe("withDocs", () => {
  it.each(addedPaths)("serves %s", async (path) => {
    const response = await withDocs(withPages).docs?.().request(path);

    expect(response?.status).toBe(statuses.ok);
  });

  it("has no document of the modules without a route", async () => {
    const response = await withDocs(composition).docs?.().request("/v1/openapi.json");

    expect(response?.status).toBe(statuses.notFound);
  });

  it("answers /docs with a page", async () => {
    const response = await withDocs(composition).docs?.().request("/docs");

    expect(response?.headers.get("Content-Type")).toContain("text/html");
  });
});
