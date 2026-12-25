import { expectTypeOf } from "vite-plus/test";
import { z } from "zod";

import { defineThresholdModule } from "../composition/defineThresholdModule";
import { defineRouter } from "./defineRouter";
import { pageActions } from "./defineRouter.testUtils";

const query = z.object({ page: z.coerce.number() });

const router = defineRouter((router) =>
  router
    .get("/", pageActions.list, { query })
    .group("/:boardId", (board) =>
      // A nested group inherits the path and the params of the group around it.
      board.group("/pages/:pageId", (page) =>
        page
          .post("/", pageActions.create, {
            body: z.strictObject({ title: z.string() }),
            input: ({ body, params }) => {
              expectTypeOf(params.boardId).toEqualTypeOf<string>();
              expectTypeOf(params.pageId).toEqualTypeOf<string>();
              expectTypeOf(body).toEqualTypeOf<{ title: string }>();

              return { name: `${params.boardId} ${params.pageId} ${body.title}` };
            },
            respond: ({ id }) => ({ body: { pageId: id }, status: 201 }),
            response: z.strictObject({ pageId: z.string() }),
            target: { kind: "board", param: "boardId" }
          })
          .put("/", pageActions.create, {
            input: ({ params }) => ({ name: `${params.boardId} ${params.pageId}` }),
            target: { kind: "page", param: "pageId" }
          })
      )
    )
    // A target alone is enough when the body has the action's own input.
    .put("/:boardId", pageActions.create, {
      body: z.strictObject({ name: z.string() }),
      target: { kind: "board", param: "boardId" }
    })
    // A body that is not declared reaches the action as it came.
    .patch("/", pageActions.create)
    .delete("/", pageActions.create, {
      input: () => ({ name: "x" }),
      respond: () => ({ status: 204 }),
      response: z.null()
    })
);

export const pages = defineThresholdModule({
  actions: pageActions,
  name: "pages",
  router,
  scopeKinds: ["instance", "board", "page"]
});

// A module without actions takes an empty router.
export const empty = defineThresholdModule({
  name: "empty",
  router: defineRouter((router) => router),
  scopeKinds: ["instance"]
});

expectTypeOf<ReturnType<NonNullable<typeof router.names>>>().toEqualTypeOf<"pages.create" | "pages.list">();

const boardQueries = defineRouter((router) =>
  router.group("/:boardId", { query: z.object({ page: z.coerce.number() }) }, (board) =>
    board
      // The shared query is the action's input, so it goes to the action as it is.
      .get("/", pageActions.list)
      .group("/pages", { query: z.object({ view: z.string() }) }, (pages) =>
        pages.get("/:pageId", pageActions.list, {
          input: ({ params, query }) => {
            expectTypeOf(params).toEqualTypeOf<Record<"boardId", string> & Record<"pageId", string>>();
            expectTypeOf(query.page).toEqualTypeOf<number>();
            expectTypeOf(query.view).toEqualTypeOf<string>();
            expectTypeOf(query.draftId).toEqualTypeOf<string>();

            return { page: query.page };
          },
          query: z.object({ draftId: z.string() })
        })
      )
  )
);

expectTypeOf<ReturnType<NonNullable<typeof boardQueries.names>>>().toEqualTypeOf<"pages.list">();

// A group's target takes a param of any path around it.
defineRouter((router) =>
  router.group("/:boardId", (board) =>
    board.group("/pages", { target: { kind: "board", param: "boardId" } }, (all) => all)
  )
);
