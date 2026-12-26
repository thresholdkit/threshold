import { type CollectedRouter, failureStatuses } from "@thresholdkit/routes";
import { ok, createCommands } from "@thresholdkit/utilities";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { ruleErrors } from "../authorization/rules";
import { GATEWAY_SCHEMA } from "../database/gatewaySchema";
import { type ActionError } from "../errors/defineErrors";
import { apiVersions } from "../routing/composedRoutes";
import { checkComposition } from "./checkComposition";
import { createWorkspace, listPages, ownerStore, workspaceModule } from "./composition.testUtils";
import { defineAction, type NamedAction } from "./defineAction";
import { defineActions } from "./defineActions";
import { type Module, defineModule } from "./defineModule";
import { defineRouter } from "./defineRouter";

const FIXTURE_SCHEMA = "a";

const scopeKinds = ["instance", "workspace"];
const provider = { getMigrations: async () => ({}) };
const pageQuery = z.object({ page: z.coerce.number() });
const actions = defineActions({ actions: { list: listPages }, commands: createCommands("a", ["list"]) });
const shared = {
  actions,
  owners: { workspace: ownerStore },
  permissions: { "a:do": ["instance"] },
  router: defineRouter((router) => router.get("/", actions.list, { query: pageQuery })),
  scopeKinds: ["instance", "workspace"],
  track: { name: "a", provider, schema: FIXTURE_SCHEMA, tenancy: "instance" }
} as const;

// One action, `<name>.list`, and its route.
const moduleOf = (name: string) => {
  const own = defineActions({ actions: { list: listPages }, commands: createCommands(name, ["list"]) });

  return defineModule({
    actions: own,
    name,
    router: defineRouter((router) => router.get("/", own.list, { query: pageQuery })),
    scopeKinds: ["instance"]
  });
};

// A route of `actions.list` as a router holds it, so that a test can break what the types would refuse.
const listRoute = { action: actions.list, method: "GET", path: "/" } as const;

// A module that no type has checked, as a cast or a spread copy can make one.
const unchecked = (router: CollectedRouter<NamedAction>) =>
  ({ actions, name: "a", router, scopeKinds: ["instance"] }) as const satisfies Module;

const problemsOf = (module: Module) => checkComposition({ modules: [module], scopeKinds: ["instance"] });

describe("checkComposition", () => {
  it("accepts a valid composition", () => {
    expect(checkComposition({ modules: [workspaceModule], scopeKinds })).toStrictEqual([]);
  });

  it("reports a structure that does not list the instance first", () => {
    expect(checkComposition({ modules: [workspaceModule], scopeKinds: ["workspace", "instance"] })).toStrictEqual([
      'the structure must list scope kind "instance" first'
    ]);
  });

  it.each(["work:space", "work space", ""])("reports the scope kind %j, which no request can name", (kind) => {
    const module = defineModule({ name: "a", owners: { [kind]: ownerStore }, scopeKinds: [kind] });

    expect(checkComposition({ modules: [module], scopeKinds: ["instance", kind] })).toStrictEqual([
      `the structure has scope kind "${kind}", which no request can name`
    ]);
  });

  it("reports names two modules share", () => {
    const modules = [defineModule({ ...shared, name: "a" }), defineModule({ ...shared, name: "b" })];

    expect(checkComposition({ modules, scopeKinds })).toStrictEqual([
      'more than one action is named "a.list"',
      'more than one module declares the owner of scope kind "workspace"',
      'more than one permission is named "a:do"',
      'more than one migration track is named "a"',
      `more than one migration track uses the database schema "${FIXTURE_SCHEMA}"`
    ]);
  });

  it("accepts two modules whose actions have the same short name", () => {
    expect(checkComposition({ modules: [moduleOf("a"), moduleOf("b")], scopeKinds: ["instance"] })).toStrictEqual([]);
  });

  it("reports one full name under two keys of a module", () => {
    const own = defineActions({
      actions: { again: listPages, list: listPages },
      commands: { again: "a.list", list: "a.list" }
    });
    const module = defineModule({
      actions: own,
      name: "a",
      router: defineRouter((router) =>
        router.get("/again", own.again, { query: pageQuery }).get("/", own.list, { query: pageQuery })
      ),
      scopeKinds: ["instance"]
    });

    expect(problemsOf(module)).toStrictEqual(['more than one action is named "a.list"']);
  });

  it("reports a module listed twice", () => {
    const quota = defineModule({ name: "quota", scopeKinds: ["instance"] });

    expect(checkComposition({ modules: [quota, quota], scopeKinds: ["instance"] })).toStrictEqual([
      'more than one module is named "quota"'
    ]);
  });

  it("reports a route listed twice", () => {
    const route = { ...listRoute, input: () => ({ page: 1 }) };

    expect(problemsOf(unchecked({ groups: [], routes: [route, route] }))).toStrictEqual([
      `more than one route is declared for "GET /${apiVersions[0]}/a"`
    ]);
  });

  it("reports two names for the param at one place, and accepts a fixed segment beside a param", () => {
    const input = () => ({ page: 1 });
    const module = defineModule({
      actions,
      name: "a",
      router: defineRouter((router) =>
        router
          .get("/new", actions.list, { input })
          .get("/:pageId", actions.list, { input })
          .get("/:id/cards", actions.list, { input })
      ),
      scopeKinds: ["instance"]
    });

    expect(problemsOf(module)).toStrictEqual([
      `the params ":pageId" and ":id" are at one place, after "/${apiVersions[0]}/a"`
    ]);
  });

  it("reports a permission that is built in", () => {
    const module = defineModule({
      name: "a",
      permissions: { "keys:manage": ["instance"] },
      scopeKinds: ["instance"]
    });

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'more than one permission is named "keys:manage"'
    ]);
  });

  it("reports a track that takes the gateway's name and schema", () => {
    const module = defineModule({
      name: "a",
      scopeKinds: ["instance"],
      track: { name: "gateway", provider, schema: GATEWAY_SCHEMA, tenancy: "instance" }
    });

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'more than one migration track is named "gateway"',
      `more than one migration track uses the database schema "${GATEWAY_SCHEMA}"`
    ]);
  });

  it("reports a module that declares the owner of the instance, which the gateway owns", () => {
    // defineModule refuses this at compile time, so the check is reached only by untyped callers.
    const module = {
      name: "a",
      owners: { instance: ownerStore },
      scopeKinds: ["instance"]
    } as const satisfies Module;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'a module declares the owner of scope kind "instance", which the gateway already owns'
    ]);
  });

  it("reports a module whose name is reserved for the gateway", () => {
    const module = { name: "keys", scopeKinds: ["instance"] } as const satisfies Module;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'module name "keys" is reserved for the gateway'
    ]);
  });

  it("reports an action whose prefix is reserved for the gateway", () => {
    const own = defineActions({ actions: { list: listPages }, commands: createCommands("keys", ["list"]) });
    const module = {
      actions: own,
      name: "a",
      router: defineRouter((router) => router.get("/", own.list, { query: pageQuery })),
      scopeKinds: ["instance"]
    } as const satisfies Module;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'action "keys.list" uses a name reserved for the gateway'
    ]);
  });

  it("reports an action whose permission is neither built in nor declared by its module", () => {
    const own = defineActions({
      actions: { create: createWorkspace },
      commands: createCommands("workspaces", ["create"])
    });
    const module = {
      actions: own,
      name: "workspaces",
      router: defineRouter((router) => router.post("/", own.create)),
      scopeKinds: ["instance"]
    } as const satisfies Module;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'action "workspaces.create" needs permission "workspaces:create", which module "workspaces" does not declare'
    ]);
  });

  it("accepts routes at the module's path, a built-in permission and names that only look reserved", () => {
    const keysAction = defineAction({
      class: "read",
      input: z.null(),
      output: z.null(),
      policy: { permission: "keys:manage" },
      run: async () => ok({ output: null }),
      summary: "A test action."
    });
    const own = defineActions({
      actions: { keys: keysAction, list: listPages },
      commands: createCommands("constructor", ["keys", "list"])
    });
    const module = {
      actions: own,
      name: "constructor",
      router: defineRouter((router) => router.post("/", own.keys).get("/", own.list, { query: pageQuery })),
      scopeKinds: ["instance"]
    } as const satisfies Module;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([]);
  });

  it("reports an action with a blank summary", () => {
    const own = defineActions({
      actions: { list: { ...listPages, summary: " " } },
      commands: createCommands("pages", ["list"])
    });
    const module = {
      actions: own,
      name: "pages",
      router: defineRouter((router) => router.get("/", own.list, { query: pageQuery })),
      scopeKinds: ["instance"]
    } as const satisfies Module;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'action "pages.list" has a blank summary'
    ]);
  });

  const gone = { code: "page_gone", status: failureStatuses.gone, summary: "The page was removed." } as const;

  // A module of its own name, with one action that declares `errors`.
  const failingModule = ({ errors, name }: { errors: readonly ActionError[]; name: string }) => {
    const failing = defineAction({
      class: "read",
      errors,
      input: pageQuery,
      output: z.array(z.string()),
      policy: { list: true },
      run: async () => ok({ output: [] }),
      summary: "A test action."
    });
    const set = defineActions({ actions: { failing }, commands: createCommands(name, ["failing"]) });

    return defineModule({
      actions: set,
      name,
      router: defineRouter((router) => router.get("/", set.failing, { query: pageQuery })),
      scopeKinds: ["instance"]
    });
  };

  it.each([
    {
      error: { ...gone, summary: " " },
      problem: 'action "a.failing" has error "page_gone" with a blank summary',
      what: "a blank summary"
    },
    {
      error: { ...gone, code: "pageGone" },
      problem: 'action "a.failing" has an error code "pageGone" that is not snake_case',
      what: "a code that is not snake_case"
    }
  ])("reports an error with $what", ({ error, problem }) => {
    expect(problemsOf(failingModule({ errors: [error], name: "a" }))).toStrictEqual([problem]);
  });

  it.each([
    { other: { ...gone, status: failureStatuses.notFound }, what: "statuses" },
    { other: { ...gone, summary: "The page is gone." }, what: "summaries" }
  ])("reports one code declared with two $what", ({ other }) => {
    const modules = [failingModule({ errors: [gone], name: "a" }), failingModule({ errors: [other], name: "b" })];

    expect(checkComposition({ modules, scopeKinds: ["instance"] })).toStrictEqual([
      'error "page_gone" is declared with different statuses or summaries'
    ]);
  });

  it("reports a module that gives a code of the gateway another meaning", () => {
    const error = { code: "forbidden", status: failureStatuses.forbidden, summary: "No." };

    expect(problemsOf(failingModule({ errors: [error], name: "a" }))).toStrictEqual([
      'error "forbidden" is declared with different statuses or summaries'
    ]);
  });

  it("accepts one declaration that two actions share, and one of the gateway", () => {
    const modules = [
      failingModule({ errors: [gone, ruleErrors.forbidden], name: "a" }),
      failingModule({ errors: [gone], name: "b" })
    ];

    expect(checkComposition({ modules, scopeKinds: ["instance"] })).toStrictEqual([]);
  });

  it("reports a module scope kind that the structure does not have", () => {
    const module = defineModule({ name: "regions", scopeKinds: ["instance", "region"] });

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'module "regions" uses scope kind "region", which the structure does not have'
    ]);
  });

  it("reports an owner for a scope kind the module does not list", () => {
    const module = {
      name: "x",
      owners: { workspace: ownerStore },
      scopeKinds: ["instance"]
    } as const satisfies Module;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'module "x" declares the owner of scope kind "workspace", which is not one of its scope kinds'
    ]);
  });

  it("reports a permission at a scope kind the module does not list", () => {
    const module = {
      name: "x",
      permissions: { "x:do": ["workspace"] },
      scopeKinds: ["instance"]
    } as const satisfies Module;

    expect(checkComposition({ modules: [module], scopeKinds: ["instance"] })).toStrictEqual([
      'permission "x:do" applies at scope kind "workspace", which module "x" does not list'
    ]);
  });

  it("reports a kind that no module owns", () => {
    expect(checkComposition({ modules: [], scopeKinds })).toStrictEqual([
      'no module declares the owner of scope kind "workspace"'
    ]);
  });
});
