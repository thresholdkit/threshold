// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { z } from "zod";

import { defineThresholdModule } from "../composition/defineThresholdModule";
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

defineRouter((router) =>
  router.post("/", pageActions.create, {
    // @ts-expect-error a failure answered with a success status
    failures: { title_taken: 200 }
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

const unrouted = defineRouter((router) => router.post("/", pageActions.create));
const dropped = defineRouter((router) => {
  router.get("/", pageActions.list, { query });

  return router.post("/", pageActions.create);
});
const foreign = defineRouter((router) =>
  router.post("/", pageActions.create).get("/", pageActions.list, { query }).post("/boards", boardActions.create)
);

// @ts-expect-error an action without a route
defineThresholdModule({ actions: pageActions, name: "pages", router: unrouted, scopeKinds: ["instance"] });
// @ts-expect-error actions and no router
defineThresholdModule({ actions: pageActions, name: "pages", scopeKinds: ["instance"] });
// @ts-expect-error a call that is not chained adds no route
defineThresholdModule({ actions: pageActions, name: "pages", router: dropped, scopeKinds: ["instance"] });
// @ts-expect-error a route to another module's action
defineThresholdModule({ actions: pageActions, name: "pages", router: foreign, scopeKinds: ["instance"] });
