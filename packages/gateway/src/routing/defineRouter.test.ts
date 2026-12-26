import { expect, it } from "vite-plus/test";
import { z } from "zod";

import { ownerStore, workspaceTenancy, workspaces } from "../composition/composition.testUtils";
import { defineComposition } from "../composition/defineComposition";
import { defineModule } from "../composition/defineModule";
import { defineRouter, type RouteDefinition } from "../composition/defineRouter";
import { apiVersions } from "./composedRoutes";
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
    router.group("/:boardId", { target: { kind: "board", param: "boardId" } }, (board) =>
      board.post("/", pageActions.create).group("/pages", (pages) => pages.get("/all", pageActions.list, { query }))
    )
  );

  expect(methodsAndPaths(router.routes)).toStrictEqual(["POST /:boardId", "GET /:boardId/pages/all"]);
});

const collectedQuery = (route: RouteDefinition | undefined) => {
  if (!(route?.query instanceof z.ZodObject)) {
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

const draftQuery = z.object({ draftId: z.string() });
const pageQuery = z.object({ page: z.coerce.number() });
const refusal = "refused";

it.each([
  {
    group: draftQuery.refine(({ draftId }) => draftId !== refusal, "group"),
    own: pageQuery,
    refused: { draftId: refusal, page: "1" },
    side: "the group's"
  },
  {
    group: draftQuery,
    own: pageQuery.refine(({ page }) => page !== 0, "own"),
    refused: { draftId: "d", page: "0" },
    side: "the route's own"
  },
  {
    group: draftQuery.refine(async ({ draftId }) => draftId !== refusal, "group"),
    own: pageQuery,
    refused: { draftId: refusal, page: "1" },
    side: "the group's async"
  },
  {
    group: draftQuery,
    own: pageQuery.refine(async ({ page }) => page !== 0, "own"),
    refused: { draftId: "d", page: "0" },
    side: "the route's own async"
  }
])("keeps $side refinement of a joined query", async ({ group, own, refused }) => {
  const { routes } = defineRouter((router) =>
    router.group("/:boardId", { query: group }, (board) =>
      board.get("/pages", pageActions.list, { input: ({ query }) => ({ page: query.page }), query: own })
    )
  );
  const query = collectedQuery(routes[0]);

  await expect(z.safeParseAsync(query, { draftId: "d", page: "1" })).resolves.toMatchObject({ success: true });
  await expect(z.safeParseAsync(query, refused)).resolves.toMatchObject({ success: false });
});

it("reports the refinement of each side of a joined query", async () => {
  const { routes } = defineRouter((router) =>
    router.group("/:boardId", { query: draftQuery.refine(() => false, "group") }, (board) =>
      board.get("/pages", pageActions.list, {
        input: ({ query }) => ({ page: query.page }),
        query: pageQuery.refine(() => false, "own")
      })
    )
  );
  const parsed = await z.safeParseAsync(collectedQuery(routes[0]), { draftId: "d", page: "1" });

  expect(parsed.error?.issues.map(({ message }) => message)).toStrictEqual(["group", "own"]);
});

it("keeps the refinement of every level of groups", async () => {
  const { routes } = defineRouter((router) =>
    router.group("/:boardId", { query: draftQuery.refine(() => false, "outer") }, (board) =>
      board.group("/drafts", { query: z.object({ view: z.string() }).refine(async () => false, "inner") }, (drafts) =>
        drafts.get("/pages", pageActions.list, {
          input: ({ query }) => ({ page: query.page }),
          query: pageQuery.refine(() => false, "own")
        })
      )
    )
  );
  const parsed = await z.safeParseAsync(collectedQuery(routes[0]), { draftId: "d", page: "1", view: "v" });

  // The async one answers last.
  expect(parsed.error?.issues.map(({ message }) => message).toSorted()).toStrictEqual(["inner", "outer", "own"]);
});

it.each([
  { group: z.strictObject(draftQuery.shape), own: z.strictObject(pageQuery.shape), success: false },
  { group: z.strictObject(draftQuery.shape), own: pageQuery, success: false },
  { group: draftQuery, own: z.strictObject(pageQuery.shape), success: false },
  { group: draftQuery, own: pageQuery, success: true },
  { group: z.strictObject(draftQuery.shape), own: z.looseObject(pageQuery.shape), success: false },
  { group: draftQuery.catchall(z.string()), own: z.strictObject(pageQuery.shape), success: false },
  { group: draftQuery.catchall(z.string()), own: pageQuery, success: false },
  { group: draftQuery, own: pageQuery.catchall(z.string()), success: false }
])("refuses a param that neither query declares when either is strict", ({ group, own, success }) => {
  const { routes } = defineRouter((router) =>
    router.group("/:boardId", { query: group }, (board) =>
      board.get("/pages", pageActions.list, { input: ({ query }) => ({ page: query.page }), query: own })
    )
  );
  const extra = { draftId: "d", other: ["x"], page: "1" };

  expect(z.safeParse(collectedQuery(routes[0]), extra).success).toBe(success);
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
          page.post("/", pageActions.create, { input: ({ params }) => ({ name: params.boardId }) })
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
  const pages = defineModule({
    actions: pageActions,
    name: "pages",
    owners: { workspace: ownerStore },
    router: defineRouter((router) =>
      router.get("/", pageActions.list, { query }).post("/:workspaceId", pageActions.create, { target })
    ),
    scopeKinds: ["instance", "workspace"]
  });

  const { routes } = defineComposition({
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
