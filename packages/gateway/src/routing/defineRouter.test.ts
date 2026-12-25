import { expect, it } from "vite-plus/test";
import { z } from "zod";

import { ownerStore, workspaceTenancy, workspaces } from "../composition/composition.testUtils";
import { defineThresholdComposition } from "../composition/defineThresholdComposition";
import { defineThresholdModule } from "../composition/defineThresholdModule";
import { apiVersions } from "./composedRoutes";
import { defineRouter, type RouteDefinition } from "./defineRouter";
import { pageActions } from "./defineRouter.testUtils";

const query = z.object({ page: z.coerce.number() });

const methodsAndPaths = (routes: readonly RouteDefinition[]) => routes.map(({ method, path }) => `${method} ${path}`);

it("adds nothing to a router when the result of a call is dropped", () => {
  const { routes } = defineRouter((router) => {
    router.get("/", pageActions.list, { query });

    return router.post("/", pageActions.create);
  });

  expect(methodsAndPaths(routes)).toStrictEqual(["POST /"]);
});

it("prefixes the routes of a group with its path, through nested groups", () => {
  const router = defineRouter((router) =>
    router.group("/:boardId", (board) =>
      board.post("/", pageActions.create).group("/pages", (pages) => pages.get("/all", pageActions.list, { query }))
    )
  );

  expect(methodsAndPaths(router.routes)).toStrictEqual(["POST /:boardId", "GET /:boardId/pages/all"]);
});

const collectedQuery = (route: RouteDefinition | undefined) => {
  if (!(route?.query instanceof z.ZodType)) {
    throw new TypeError("The route has no query.");
  }

  return route.query;
};

it("joins a group's query and a route's own into one schema that enforces both", () => {
  const { routes } = defineRouter((router) =>
    router.group("/:boardId", { query: z.strictObject({ draftId: z.string() }) }, (board) =>
      board.get("/", pageActions.list, {
        input: ({ query }) => ({ page: query.page }),
        query: z.strictObject({ page: z.coerce.number() })
      })
    )
  );
  const query = collectedQuery(routes[0]);

  expect(query.parse({ draftId: "d", page: "2" })).toStrictEqual({ draftId: "d", page: 2 });
  expect(query.safeParse({ page: "2" }).success).toBe(false);
  expect(query.safeParse({ draftId: "d" }).success).toBe(false);
  expect(query.safeParse({ draftId: "d", other: "x", page: "2" }).success).toBe(false);
});

it("joins the queries of two nested groups", () => {
  const { routes } = defineRouter((router) =>
    router.group("/:boardId", { query: z.object({ draftId: z.string() }) }, (board) =>
      board.group("/pages", { query: z.object({ view: z.string() }) }, (pages) =>
        pages.get("/", pageActions.list, { input: ({ query }) => ({ page: query.view.length }) })
      )
    )
  );
  const query = collectedQuery(routes[0]);

  expect(query.parse({ draftId: "d", view: "v" })).toStrictEqual({ draftId: "d", view: "v" });
  expect(query.safeParse({ view: "v" }).success).toBe(false);
  expect(query.safeParse({ draftId: "d" }).success).toBe(false);
});

it("gives the target of a group to the routes of the groups inside it", () => {
  const target = { kind: "board", param: "boardId" } as const;
  const { routes } = defineRouter((router) =>
    router.group("/:boardId", { target }, (board) =>
      board.group("/pages", (pages) => pages.group("/drafts", (drafts) => drafts.post("/", pageActions.create)))
    )
  );

  expect(routes.map((route) => route.target)).toStrictEqual([target]);
});

it("keeps the target of a route, or of a nearer group, over the target of a group around it", () => {
  const { routes } = defineRouter((router) =>
    router.group("/:boardId", { target: { kind: "board", param: "boardId" } }, (board) =>
      board
        .post("/", pageActions.create, { target: { kind: "workspace", param: "boardId" } })
        .group("/pages/:pageId", { target: { kind: "page", param: "pageId" } }, (page) =>
          page.post("/", pageActions.create)
        )
    )
  );

  expect(routes.map((route) => route.target)).toStrictEqual([
    { kind: "workspace", param: "boardId" },
    { kind: "page", param: "pageId" }
  ]);
});

it("lists every module's routes on the composition under the module's name, with their mapping", () => {
  const target = { kind: "workspace", param: "workspaceId" } as const;
  const pages = defineThresholdModule({
    actions: pageActions,
    name: "pages",
    owners: { workspace: ownerStore },
    router: defineRouter((router) =>
      router.get("/", pageActions.list, { query }).post("/:workspaceId", pageActions.create, { target })
    ),
    scopeKinds: ["instance", "workspace"]
  });

  const { routes } = defineThresholdComposition({
    modules: [pages],
    structure: workspaces,
    tenancy: workspaceTenancy
  });

  // The routes of the gateway's own actions are on the composition too.
  expect(routes.filter(({ action }) => action.name.startsWith("pages."))).toStrictEqual([
    { action: pageActions.list, method: "GET", path: `/${apiVersions[0]}/pages`, query },
    { action: pageActions.create, method: "POST", path: `/${apiVersions[0]}/pages/:workspaceId`, target }
  ]);
});
