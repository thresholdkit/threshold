import { type Refused, createCommands, ok } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";
import { z } from "zod";

import { createRouter } from "../composition/createRouter";
import { defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { defineModule } from "../composition/defineModule";
import { catalogOperations } from "./catalogOperations";
import { pageActions } from "./createRouter.testUtils";

const query = z.object({ page: z.coerce.number() });

const router = createRouter((router) =>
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

export const pages = defineModule({
  actions: pageActions,
  name: "pages",
  router,
  scopeKinds: ["instance", "board", "page"]
});

// A module without actions takes an empty router.
export const empty = defineModule({
  name: "empty",
  router: createRouter((router) => router),
  scopeKinds: ["instance"]
});

expectTypeOf<ReturnType<NonNullable<typeof router.names>>>().toEqualTypeOf<"pages.create" | "pages.list">();
// The router knows the kinds of its targets, also when a chain is returned as it is.
expectTypeOf<ReturnType<NonNullable<typeof router.kinds>>>().toEqualTypeOf<"board" | "page">();

const boardQueries = createRouter((router) =>
  router.group(
    "/:boardId",
    { query: z.object({ page: z.coerce.number() }), target: { kind: "board", param: "boardId" } },
    (board) =>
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
createRouter((router) =>
  router.group("/:boardId", (board) =>
    board.group("/pages", { target: { kind: "board", param: "boardId" } }, (all) => all)
  )
);

// A param is taken by the target of its route or of a group, or by `input`. Routes may share a name at one place, and a
// fixed segment may stand beside a param.
createRouter((router) =>
  router
    .get("/new-1/b2", pageActions.list, { query })
    .get("/:pageId", pageActions.list, { input: () => ({ page: 1 }) })
    .post("/:pageId/cards/:cardId", pageActions.create, { input: () => ({ name: "x" }) })
    .group("/:pageId", { target: { kind: "page", param: "pageId" } }, (page) =>
      page.post("/", pageActions.create).group("/copies", (copies) => copies.post("/", pageActions.create))
    )
);

// Where the options may be left out, `undefined` may stand for them, and they may be spread.
createRouter((router) => router.post("/", pageActions.create, undefined));
createRouter((router) => router.get("/", catalogOperations.ledger, undefined));

const named = z.strictObject({ name: z.string() });
declare const maybeOne: [{ body: typeof named }] | [];
declare const several: { body: typeof named }[];

createRouter((router) => router.post("/", pageActions.create, ...maybeOne));
createRouter((router) => router.post("/", pageActions.create, ...several));

// What the refusals of a route without options say. The first signature of a method refuses the path.
type RefusedPath<Add> = Add extends {
  (path: infer Path, action: never): unknown;
  (...args: never[]): unknown;
}
  ? Path
  : never;

createRouter((router) => {
  expectTypeOf<RefusedPath<typeof router.get<"/", typeof pageActions.list>>>().toEqualTypeOf<
    "/" & Refused<"add options with `query` or `input`: the route passes on nothing that fits the action's input">
  >();
  expectTypeOf<RefusedPath<typeof router.post<"/:boardId", typeof pageActions.create>>>().toEqualTypeOf<
    "/:boardId" & Refused<"add options with `input` or a `target`: nothing takes the path param boardId">
  >();

  return router;
});

createRouter((router) =>
  router.group("/a", { query: z.object({ draftId: z.string() }) }, (drafts) => {
    expectTypeOf<RefusedPath<typeof drafts.get<"/", typeof pageActions.list>>>().toEqualTypeOf<
      "/" & Refused<"add options with `input`: the query of the group does not fit the action's input">
    >();
    expectTypeOf<RefusedPath<typeof drafts.post<"/", typeof pageActions.create>>>().toEqualTypeOf<
      "/" & Refused<"add options with `input`: a group with a query is around this route">
    >();

    return drafts;
  })
);

// A query of the route helps only where the action takes what the group's query gives, and needs more.
const draftInput = z.strictObject({ draftId: z.string(), page: z.number() });
const draftActions = defineActions({
  actions: {
    list: defineAction({
      class: "read",
      input: draftInput,
      output: z.object({}),
      policy: { list: true },
      run: async () => ok({ output: {} }),
      summary: "A test action."
    })
  },
  commands: createCommands("drafts", ["list"])
});

createRouter((router) =>
  router.group("/a", { query: z.object({ draftId: z.string() }) }, (drafts) => {
    expectTypeOf<RefusedPath<typeof drafts.get<"/", typeof draftActions.list>>>().toEqualTypeOf<
      "/" & Refused<"add options with `query` or `input`: the query of the group lacks a param of the action's input">
    >();

    return drafts.get("/", draftActions.list, { query });
  })
);

createRouter((router) =>
  router.group("/a", { query: z.object({ page: z.string() }) }, (pages) => {
    expectTypeOf<RefusedPath<typeof pages.get<"/", typeof pageActions.list>>>().toEqualTypeOf<
      "/" & Refused<"add options with `input`: the query of the group does not fit the action's input">
    >();

    return pages;
  })
);

// Where the param of the path is not all that is missing, a target does not help: the route needs `input` all the same.
createRouter((router) => {
  expectTypeOf<RefusedPath<typeof router.get<"/:boardId", typeof pageActions.list>>>().toEqualTypeOf<
    "/:boardId" & Refused<"add options with `input`: the route passes on nothing that fits the action's input">
  >();

  return router.group("/a", { query: z.object({ draftId: z.string() }) }, (drafts) => {
    expectTypeOf<RefusedPath<typeof drafts.post<"/:boardId", typeof pageActions.create>>>().toEqualTypeOf<
      "/:boardId" & Refused<"add options with `input`: a group with a query is around this route">
    >();

    return drafts;
  });
});

// A route has one target, so it does not help where the full path has two params, also when a group takes one of them.
createRouter((router) => {
  expectTypeOf<RefusedPath<typeof router.post<"/:boardId/cards/:cardId", typeof pageActions.create>>>().toEqualTypeOf<
    "/:boardId/cards/:cardId" &
      Refused<
        | "add options with `input`: nothing takes the path param boardId"
        | "add options with `input`: nothing takes the path param cardId"
      >
  >();

  return router.group("/:boardId", { target: { kind: "board", param: "boardId" } }, (board) => {
    expectTypeOf<RefusedPath<typeof board.post<"/:cardId", typeof pageActions.create>>>().toEqualTypeOf<
      "/:cardId" & Refused<"add options with `input`: nothing takes the path param cardId">
    >();

    return board;
  });
});

// A query is an object, so it does not help an action whose input is none.
const nameActions = defineActions({
  actions: {
    find: defineAction({
      class: "read",
      input: z.string(),
      output: z.object({}),
      policy: { list: true },
      run: async () => ok({ output: {} }),
      summary: "A test action."
    })
  },
  commands: createCommands("names", ["find"])
});

createRouter((router) => {
  expectTypeOf<RefusedPath<typeof router.get<"/", typeof nameActions.find>>>().toEqualTypeOf<
    "/" & Refused<"add options with `input`: the route passes on nothing that fits the action's input">
  >();

  return router.get("/", nameActions.find, { input: () => "x" });
});

// Options typed for one path fit a route of another.
createRouter((router) => {
  const options: NonNullable<Parameters<typeof router.get<"/", typeof pageActions.list>>[2]> = {
    input: () => ({ page: 1 })
  };

  return router.get("/:id", pageActions.list, options);
});

// What is not written as a literal cannot be checked here.
declare const somePath: `/${string}`;
declare const someName: string;

createRouter((router) => router.get(somePath, pageActions.list, { query }));
defineModule({ name: someName, scopeKinds: ["instance"] });
defineModule({ name: "Pages-2_b", scopeKinds: ["instance"] });

// The names of the actions and the kinds of the targets come with a used router.
const composing = createRouter((used) =>
  used
    .group("/nested", (nested) => nested.use(router))
    .use(createRouter((own) => own.post("/drafts", pageActions.create)))
);

export const composed = defineModule({
  actions: pageActions,
  name: "composed",
  router: composing,
  scopeKinds: ["instance", "board", "page"]
});

expectTypeOf<ReturnType<NonNullable<typeof composing.names>>>().toEqualTypeOf<"pages.create" | "pages.list">();
expectTypeOf<ReturnType<NonNullable<typeof composing.kinds>>>().toEqualTypeOf<"board" | "page">();
