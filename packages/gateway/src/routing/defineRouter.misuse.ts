// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { createCommands } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";
import { z } from "zod";

import { defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { defineModule } from "../composition/defineModule";
import { catalogOperations } from "./catalogOperations";
import { defineRouter } from "./defineRouter";
import { boardActions, pageActions } from "./defineRouter.testUtils";

const query = z.object({ page: z.coerce.number() });

// @ts-expect-error one method and path twice
defineRouter((router) => router.get("/", pageActions.list, { query }).get("/", pageActions.list, { query }));
defineRouter((router) =>
  router
    .get("/a/b", pageActions.list, { query })
    // @ts-expect-error one method and path twice, once through a group
    .group("/a", (nested) => nested.get("/b", pageActions.list, { query }))
);
// @ts-expect-error a query that is not an object
defineRouter((router) => router.get("/", pageActions.list, { input: () => ({ page: 1 }), query: z.string() }));
// @ts-expect-error a group at "/"
defineRouter((router) => router.group("/", (nested) => nested));
defineRouter((outer) =>
  // @ts-expect-error a group that returns the router around it
  outer.group("/a", () => outer.get("/", pageActions.list, { query }))
);
// @ts-expect-error a callback that returns nothing
defineRouter((router) => {
  router.get("/", pageActions.list, { query });
});
// @ts-expect-error a catalog operation, which only the outlet's router takes
defineRouter((router) => router.get("/", catalogOperations.ledger));
// @ts-expect-error a function where an action goes
defineRouter((router) => router.get("/", () => "hello"));
// @ts-expect-error a target from a param that the path does not have
defineRouter((router) => router.post("/:boardId", pageActions.create, { target: { kind: "board", param: "id" } }));
defineRouter((router) =>
  // @ts-expect-error an input that reads a param the path does not have
  router.post("/:boardId", pageActions.create, { input: ({ params }) => ({ name: params.id }) })
);
// @ts-expect-error an input that misses a field
defineRouter((router) => router.post("/", pageActions.create, { input: () => ({}) }));
// @ts-expect-error a body that is not the action's input, with no `input`
defineRouter((router) => router.post("/", pageActions.create, { body: z.object({ title: z.string() }) }));
// @ts-expect-error a body on a GET
defineRouter((router) => router.get("/", pageActions.list, { body: query, query }));
// @ts-expect-error a body on a DELETE
defineRouter((router) => router.delete("/", pageActions.list, { body: query, query }));
// @ts-expect-error a GET whose action needs input, with no `query`
defineRouter((router) => router.get("/", pageActions.list));
defineRouter((router) =>
  // @ts-expect-error `respond` without a `response` schema
  router.post("/", pageActions.create, { respond: ({ id }) => ({ body: id, status: 201 }) })
);
defineRouter((router) =>
  router.post("/", pageActions.create, {
    // @ts-expect-error a body that the `response` schema does not take
    respond: () => ({ body: 1, status: 200 }),
    response: z.string()
  })
);
defineRouter((router) =>
  router.post("/", pageActions.create, {
    // @ts-expect-error a status that is not a success status of a route
    respond: () => ({ status: 418 }),
    response: z.null()
  })
);
defineRouter((router) =>
  router.post("/", pageActions.create, {
    // @ts-expect-error a 204 with a body
    respond: () => ({ body: null, status: 204 }),
    response: z.null()
  })
);

const shared = z.object({ page: z.coerce.number() });
const draft = z.object({ draftId: z.string() });

defineRouter((router) =>
  router.group("/a", { query: draft }, (a) =>
    // @ts-expect-error a route that repeats a query param of its group
    a.get("/", pageActions.list, { input: () => ({ page: 1 }), query: draft })
  )
);
defineRouter((router) =>
  router.group("/a", { query: draft }, (a) =>
    // @ts-expect-error a nested group that repeats a query param of the group around it
    a.group("/b", { query: draft }, (b) => b)
  )
);
defineRouter((router) =>
  router.group("/a", { query: draft }, (a) =>
    // @ts-expect-error a GET without `input` whose action does not take the group's query param
    a.get("/", pageActions.list, { query: shared })
  )
);
defineRouter((router) =>
  router.group("/a", { query: draft }, (a) =>
    // @ts-expect-error a DELETE without `input` whose action does not take the group's query param
    a.delete("/", pageActions.list, { query: shared })
  )
);
defineRouter((router) =>
  router.group("/a", { query: draft }, (a) =>
    // @ts-expect-error a POST without `input` under a group query, which it would ignore
    a.post("/", pageActions.create)
  )
);

defineRouter((router) =>
  // @ts-expect-error a group target from a param that the group's full path does not have
  router.group("/:boardId", { target: { kind: "board", param: "id" } }, (board) => board)
);

// @ts-expect-error a POST without `input` with a query of its own, which it would ignore
defineRouter((router) => router.post("/", pageActions.create, { query }));

// @ts-expect-error `response` without `respond`
defineRouter((router) => router.post("/", pageActions.create, { response: z.null() }));

const listInput = () => ({ page: 1 });

// @ts-expect-error a path with a capital letter
defineRouter((router) => router.get("/Pages", pageActions.list, { query }));
// @ts-expect-error a path with an empty segment
defineRouter((router) => router.get("/a//b", pageActions.list, { query }));
// @ts-expect-error a path that ends with "/"
defineRouter((router) => router.get("/a/", pageActions.list, { query }));
// @ts-expect-error a path with a dot
defineRouter((router) => router.get("/pages.json", pageActions.list, { query }));
// @ts-expect-error a param without a name
defineRouter((router) => router.get("/:", pageActions.list, { input: listInput }));
// @ts-expect-error a param whose name starts with a digit
defineRouter((router) => router.get("/:1", pageActions.list, { input: listInput }));
// @ts-expect-error a wildcard
defineRouter((router) => router.get("/*", pageActions.list, { query }));
// @ts-expect-error a group path outside the grammar
defineRouter((router) => router.group("/Pages", (nested) => nested));
// @ts-expect-error a group path that ends with "/"
defineRouter((router) => router.group("/pages/", (nested) => nested));

// @ts-expect-error a GET of an action that does more than read
defineRouter((router) => router.get("/", pageActions.create, { input: () => ({ name: "x" }) }));

defineRouter((router) =>
  // @ts-expect-error a param that a path names twice
  router.get("/:id/pages/:id", pageActions.list, { input: listInput })
);
defineRouter((router) =>
  router.group("/:id", (board) =>
    // @ts-expect-error a param that a group and a route under it both name
    board.get("/pages/:id", pageActions.list, { input: listInput })
  )
);

defineRouter((router) =>
  router
    .get("/:pageId", pageActions.list, { input: listInput })
    // @ts-expect-error two names for the param at one place
    .get("/:id/cards", pageActions.list, { input: listInput })
);
defineRouter((router) =>
  router
    .post("/:boardId/:pageId", pageActions.create, { input: () => ({ name: "x" }) })
    // @ts-expect-error two names for the param at one place, deeper, with another method
    .delete("/:board/:id", pageActions.create, { input: () => ({ name: "x" }) })
);
defineRouter((router) =>
  router.get("/a/:pageId", pageActions.list, { input: listInput }).group("/a", (nested) =>
    // @ts-expect-error two names for the param at one place, once through a group
    nested.get("/:id", pageActions.list, { input: listInput })
  )
);

// @ts-expect-error a path param that nothing takes, with no options
defineRouter((router) => router.post("/:boardId", pageActions.create));
defineRouter((router) =>
  // @ts-expect-error a path param that neither a target nor `input` takes
  router.get("/:pageId", pageActions.list, { query })
);
defineRouter((router) =>
  // @ts-expect-error one of two path params that nothing takes
  router.get("/:boardId/:pageId", pageActions.list, { query, target: { kind: "board", param: "boardId" } })
);
defineRouter((router) =>
  router.group("/:boardId", { target: { kind: "board", param: "boardId" } }, (board) =>
    board.group("/:pageId", { target: { kind: "page", param: "pageId" } }, (page) =>
      // @ts-expect-error the nearer target replaces the one that took "boardId"
      page.post("/", pageActions.create)
    )
  )
);

const instanceTarget = defineRouter((router) =>
  router.post("/:id", pageActions.create, { target: { kind: "instance", param: "id" } })
);
const unlistedTarget = defineRouter((router) =>
  router.post("/:id", pageActions.create, { target: { kind: "board", param: "id" } })
);
const unlistedGroupTarget = defineRouter((router) =>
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

const unrouted = defineRouter((router) => router.post("/", pageActions.create));
const dropped = defineRouter((router) => {
  router.get("/", pageActions.list, { query });

  return router.post("/", pageActions.create);
});
const foreign = defineRouter((router) =>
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
      class: "read",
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
defineRouter((router) => router.get("/", find));
// @ts-expect-error a DELETE without `input` and `query` whose action takes what no query is read as
defineRouter((router) => router.delete("/", find));
