// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { createRouterFactory, defineRoutedAction, type RoutedAction } from "@thresholdkit/routes";
import { ok, createCommands } from "@thresholdkit/utilities";
import { z } from "zod";

import { actionClasses } from "../composition/actionClasses";
import { createRouter } from "../composition/createRouter";
import { defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { defineModule } from "../composition/defineModule";
import { catalogOperations } from "./catalogOperations";
import { boardActions, pageActions } from "./createRouter.testUtils";

const query = z.object({ page: z.coerce.number() });

// @ts-expect-error one method and path twice
createRouter((router) => router.get("/", pageActions.list, { query }).get("/", pageActions.list, { query }));
createRouter((router) =>
  router
    .get("/a/b", pageActions.list, { query })
    // @ts-expect-error one method and path twice, once through a group
    .group("/a", (nested) => nested.get("/b", pageActions.list, { query }))
);
// @ts-expect-error a query that is not an object
createRouter((router) => router.get("/", pageActions.list, { input: () => ({ page: 1 }), query: z.string() }));
// @ts-expect-error a group at "/"
createRouter((router) => router.group("/", (nested) => nested));
createRouter((outer) =>
  // @ts-expect-error a group that returns the router around it
  outer.group("/a", () => outer.get("/", pageActions.list, { query }))
);
// @ts-expect-error a callback that returns nothing
createRouter((router) => {
  router.get("/", pageActions.list, { query });
});
// @ts-expect-error a `GET` of an operation of the catalog that is not a read
createRouter((router) => router.get("/apply", catalogOperations.apply, { input: ({ query }) => query }));
// @ts-expect-error a function where an action goes
createRouter((router) => router.get("/", () => "hello"));
// @ts-expect-error a target from a param that the path does not have
createRouter((router) => router.post("/:boardId", pageActions.create, { target: { kind: "board", param: "id" } }));
createRouter((router) =>
  // @ts-expect-error an input that reads a param the path does not have
  router.post("/:boardId", pageActions.create, { input: ({ params }) => ({ name: params.id }) })
);
// @ts-expect-error an input that misses a field
createRouter((router) => router.post("/", pageActions.create, { input: () => ({}) }));
// @ts-expect-error a body that is not the action's input, with no `input`
createRouter((router) => router.post("/", pageActions.create, { body: z.object({ title: z.string() }) }));
// @ts-expect-error a body on a GET
createRouter((router) => router.get("/", pageActions.list, { body: query, query }));
// @ts-expect-error a body on a DELETE
createRouter((router) => router.delete("/", pageActions.list, { body: query, query }));
// @ts-expect-error a GET whose action needs input, with no `query`
createRouter((router) => router.get("/", pageActions.list));
createRouter((router) =>
  // @ts-expect-error `respond` without a `response` schema
  router.post("/", pageActions.create, { respond: ({ id }) => ({ body: id, status: 201 }) })
);
createRouter((router) =>
  router.post("/", pageActions.create, {
    // @ts-expect-error a body that the `response` schema does not take
    respond: () => ({ body: 1, status: 200 }),
    response: z.string()
  })
);
createRouter((router) =>
  router.post("/", pageActions.create, {
    // @ts-expect-error a status that is not a success status of a route
    respond: () => ({ status: 418 }),
    response: z.null()
  })
);
createRouter((router) =>
  router.post("/", pageActions.create, {
    // @ts-expect-error a 204 with a body
    respond: () => ({ body: null, status: 204 }),
    response: z.null()
  })
);

const shared = z.object({ page: z.coerce.number() });
const draft = z.object({ draftId: z.string() });

createRouter((router) =>
  router.group("/a", { query: draft }, (a) =>
    // @ts-expect-error a route that repeats a query param of its group
    a.get("/", pageActions.list, { input: () => ({ page: 1 }), query: draft })
  )
);
createRouter((router) =>
  router.group("/a", { query: draft }, (a) =>
    // @ts-expect-error a nested group that repeats a query param of the group around it
    a.group("/b", { query: draft }, (b) => b)
  )
);
createRouter((router) =>
  router.group("/a", { query: draft }, (a) =>
    // @ts-expect-error a GET without `input` whose action does not take the group's query param
    a.get("/", pageActions.list, { query: shared })
  )
);
createRouter((router) =>
  router.group("/a", { query: draft }, (a) =>
    // @ts-expect-error a DELETE without `input` whose action does not take the group's query param
    a.delete("/", pageActions.list, { query: shared })
  )
);
createRouter((router) =>
  router.group("/a", { query: draft }, (a) =>
    // @ts-expect-error a POST without `input` under a group query, which it would ignore
    a.post("/", pageActions.create)
  )
);

createRouter((router) =>
  router.group("/a", { query: draft }, (a) =>
    // @ts-expect-error a GET without options whose action does not take the group's query param
    a.get("/", pageActions.list)
  )
);
createRouter((router) =>
  router.group("/a", { query: draft }, (a) =>
    // @ts-expect-error a POST with options and without `input` under a group query
    a.post("/", pageActions.create, {})
  )
);

createRouter((router) =>
  // @ts-expect-error a group target from a param that the group's full path does not have
  router.group("/:boardId", { target: { kind: "board", param: "id" } }, (board) => board)
);

// @ts-expect-error a POST without `input` with a query of its own, which it would ignore
createRouter((router) => router.post("/", pageActions.create, { query }));

// @ts-expect-error `response` without `respond`
createRouter((router) => router.post("/", pageActions.create, { response: z.null() }));

const listInput = () => ({ page: 1 });

// @ts-expect-error a path with a capital letter
createRouter((router) => router.get("/Pages", pageActions.list, { query }));
// @ts-expect-error a path with an empty segment
createRouter((router) => router.get("/a//b", pageActions.list, { query }));
// @ts-expect-error a path that ends with "/"
createRouter((router) => router.get("/a/", pageActions.list, { query }));
// @ts-expect-error a path with a dot
createRouter((router) => router.get("/pages.json", pageActions.list, { query }));
// @ts-expect-error a param without a name
createRouter((router) => router.get("/:", pageActions.list, { input: listInput }));
// @ts-expect-error a param whose name starts with a digit
createRouter((router) => router.get("/:1", pageActions.list, { input: listInput }));
// @ts-expect-error a wildcard
createRouter((router) => router.get("/*", pageActions.list, { query }));
// @ts-expect-error a group path outside the grammar
createRouter((router) => router.group("/Pages", (nested) => nested));
// @ts-expect-error a group path that ends with "/"
createRouter((router) => router.group("/pages/", (nested) => nested));

// @ts-expect-error a GET of an action that does more than read
createRouter((router) => router.get("/", pageActions.create, { input: () => ({ name: "x" }) }));

createRouter((router) =>
  // @ts-expect-error a param that a path names twice
  router.get("/:id/pages/:id", pageActions.list, { input: listInput })
);
createRouter((router) =>
  router.group("/:id", (board) =>
    // @ts-expect-error a param that a group and a route under it both name
    board.get("/pages/:id", pageActions.list, { input: listInput })
  )
);

createRouter((router) =>
  router
    .get("/:pageId", pageActions.list, { input: listInput })
    // @ts-expect-error two names for the param at one place
    .get("/:id/cards", pageActions.list, { input: listInput })
);
createRouter((router) =>
  router
    .post("/:boardId/:pageId", pageActions.create, { input: () => ({ name: "x" }) })
    // @ts-expect-error two names for the param at one place, deeper, with another method
    .delete("/:board/:id", pageActions.create, { input: () => ({ name: "x" }) })
);
createRouter((router) =>
  router.get("/a/:pageId", pageActions.list, { input: listInput }).group("/a", (nested) =>
    // @ts-expect-error two names for the param at one place, once through a group
    nested.get("/:id", pageActions.list, { input: listInput })
  )
);

// @ts-expect-error a path param that nothing takes, with no options
createRouter((router) => router.post("/:boardId", pageActions.create));
// @ts-expect-error a path param that nothing takes, with `undefined` for the options
createRouter((router) => router.post("/:boardId", pageActions.create, undefined));
createRouter((router) =>
  // @ts-expect-error a path param that neither a target nor `input` takes
  router.get("/:pageId", pageActions.list, { query })
);
createRouter((router) =>
  // @ts-expect-error one of two path params that nothing takes
  router.get("/:boardId/:pageId", pageActions.list, { query, target: { kind: "board", param: "boardId" } })
);
createRouter((router) =>
  router.group("/:boardId", { target: { kind: "board", param: "boardId" } }, (board) =>
    board.group("/:pageId", { target: { kind: "page", param: "pageId" } }, (page) =>
      // @ts-expect-error the nearer target replaces the one that took "boardId"
      page.post("/", pageActions.create)
    )
  )
);

const instanceTarget = createRouter((router) =>
  router.post("/:id", pageActions.create, { target: { kind: "instance", param: "id" } })
);
const unlistedTarget = createRouter((router) =>
  router.post("/:id", pageActions.create, { target: { kind: "board", param: "id" } })
);
const unlistedGroupTarget = createRouter((router) =>
  router.group("/:id", { target: { kind: "board", param: "id" } }, (board) => board.post("/", pageActions.create))
);
const createOnly = defineActions({
  actions: { create: pageActions.create },
  commands: createCommands("pages", ["create"])
});

// @ts-expect-error a target of the instance, which has no id
defineModule({ actions: createOnly, name: "pages", router: instanceTarget, scopeKinds: ["instance"] });
// @ts-expect-error a target of a kind that the module does not list
defineModule({ actions: createOnly, name: "pages", router: unlistedTarget, scopeKinds: ["instance"] });
// @ts-expect-error a group target of a kind that the module does not list
defineModule({ actions: createOnly, name: "pages", router: unlistedGroupTarget, scopeKinds: ["instance"] });

// @ts-expect-error a module name of two segments
defineModule({ name: "catalog/ledger", scopeKinds: ["instance"] });
// @ts-expect-error a module name with a param
defineModule({ name: "roles/:x", scopeKinds: ["instance"] });
// @ts-expect-error a module name that is a wildcard
defineModule({ name: "*", scopeKinds: ["instance"] });
// @ts-expect-error an empty module name
defineModule({ name: "", scopeKinds: ["instance"] });
// @ts-expect-error a module name that does not start with a letter
defineModule({ name: "1a", scopeKinds: ["instance"] });

const unrouted = createRouter((router) => router.post("/", pageActions.create));
const dropped = createRouter((router) => {
  router.get("/", pageActions.list, { query });

  return router.post("/", pageActions.create);
});
const foreign = createRouter((router) =>
  router.post("/", pageActions.create).get("/", pageActions.list, { query }).post("/boards", boardActions.create)
);

// @ts-expect-error an action without a route
defineModule({ actions: pageActions, name: "pages", router: unrouted, scopeKinds: ["instance"] });
// @ts-expect-error actions and no router
defineModule({ actions: pageActions, name: "pages", scopeKinds: ["instance"] });
// @ts-expect-error a call that is not chained adds no route
defineModule({ actions: pageActions, name: "pages", router: dropped, scopeKinds: ["instance"] });
// @ts-expect-error a route to another module's action
defineModule({ actions: pageActions, name: "pages", router: foreign, scopeKinds: ["instance"] });

const byName = z.object({ name: z.string() });
const byId = z.object({ id: z.string() });

const { find } = defineActions({
  actions: {
    find: defineAction({
      class: actionClasses.read,
      input: z.union([byName, byId]),
      output: z.null(),
      policy: { list: true },
      run: async () => ok({ output: null }),
      summary: "A test action."
    })
  },
  commands: createCommands("pages", ["find"])
});

// @ts-expect-error a GET without `input` and `query` whose action takes what no query is read as
createRouter((router) => router.get("/", find));
// @ts-expect-error a DELETE without `input` and `query` whose action takes what no query is read as
createRouter((router) => router.delete("/", find));

const creating = createRouter((router) => router.post("/", pageActions.create));
const reading = createRouter((router) => router.get("/:pageId", pageActions.list, { input: () => ({ page: 1 }) }));

createRouter((router) =>
  // @ts-expect-error a route of a used router that is declared already
  router.post("/", pageActions.create).use(creating)
);
// @ts-expect-error a route that a used router has already
createRouter((router) => router.use(creating).post("/", pageActions.create));
createRouter((router) =>
  // @ts-expect-error the same router twice at one place
  router.use(creating).use(creating)
);
createRouter((router) =>
  // @ts-expect-error a param that another route names otherwise at this place
  router.get("/:id", pageActions.list, { input: () => ({ page: 1 }) }).use(reading)
);

const loose = createRouterFactory<RoutedAction, "read">()((router) =>
  router.get(
    "/",
    defineRoutedAction({
      class: actionClasses.read,
      input: z.strictObject({}),
      name: "status:ping",
      output: z.object({})
    })
  )
);

// @ts-expect-error a router of other actions
createRouter((router) => router.use(loose));
createRouter((router) =>
  router.group("/pages", { query: z.object({ view: z.string() }) }, (pages) =>
    // @ts-expect-error under a group with a query
    pages.use(creating)
  )
);
createRouter((router) =>
  router.group("/:boardId", { target: { kind: "board", param: "boardId" } }, (board) =>
    // @ts-expect-error under a group with a target
    board.use(creating)
  )
);
createRouter((router) =>
  router.group("/:boardId", (board) =>
    // @ts-expect-error under a group with a param in its path
    board.use(creating)
  )
);
// @ts-expect-error an object with a `getRoutes` of its own
createRouter((router) => router.use({ getRoutes: creating.getRoutes }));

const droppedUse = createRouter((router) => {
  router.use(createRouter((own) => own.get("/", pageActions.list, { query })));

  return router.use(creating);
});

// @ts-expect-error a `use` that is not chained adds no route
defineModule({ actions: pageActions, name: "pages", router: droppedUse, scopeKinds: ["instance"] });
