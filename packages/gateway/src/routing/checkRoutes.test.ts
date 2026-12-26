import { type CollectedRouter, successStatuses } from "@thresholdkit/routes";
import { createCommands } from "@thresholdkit/utilities";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import type { NamedAction } from "../composition/defineAction";

import { createWorkspace, listPages } from "../composition/composition.testUtils";
import { defineActions } from "../composition/defineActions";
import { type Module, defineModule } from "../composition/defineModule";
import { defineRouter } from "../composition/defineRouter";
import { routingProblems } from "./checkRoutes";
import { apiVersions } from "./composedRoutes";

const pageQuery = z.object({ page: z.coerce.number() });
const actions = defineActions({ actions: { list: listPages }, commands: createCommands("a", ["list"]) });

// A route of `actions.list` as a router holds it, so that a test can break what the types would refuse.
const listRoute = { action: actions.list, method: "GET", path: "/" } as const;

// A module that no type has checked, as a cast or a spread copy can make one.
const unchecked = (router: CollectedRouter<NamedAction>) =>
  ({ actions, name: "a", router, scopeKinds: ["instance"] }) as const satisfies Module;

describe("routingProblems", () => {
  it("reports an action without a route", () => {
    expect(routingProblems(unchecked({ groups: [], routes: [] }))).toStrictEqual([
      'action "a.list" of module "a" has no route'
    ]);
  });

  it("reports a route to an action that another module declares", () => {
    const other = defineActions({ actions: { list: listPages }, commands: createCommands("b", ["list"]) });
    const routes = [listRoute, { ...listRoute, action: other.list, path: "/b" }];

    expect(routingProblems(unchecked({ groups: [], routes }))).toStrictEqual([
      `route "GET /${apiVersions[0]}/a/b" runs action "b.list", which module "a" does not declare`
    ]);
  });

  it.each(["/Pages", "/pages/", "/pages//all", "/pages.json", "/:", "/*"] as const)(
    "reports the path %j, which is outside the grammar",
    (path) => {
      expect(routingProblems(unchecked({ groups: [], routes: [{ ...listRoute, path }] }))).toContain(
        `route "GET /${apiVersions[0]}/a${path}" has a path outside the path grammar`
      );
    }
  );

  it('reports a group at "/"', () => {
    expect(routingProblems(unchecked({ groups: ["/"], routes: [listRoute] }))).toStrictEqual([
      'module "a" groups routes at "/"'
    ]);
  });

  it("reports a GET of an action that does more than read", () => {
    const own = defineActions({ actions: { create: createWorkspace }, commands: createCommands("a", ["create"]) });
    const module = defineModule({
      actions: own,
      name: "a",
      permissions: { "workspaces:create": ["instance"] },
      router: defineRouter((router) => router.get("/", own.create, { input: () => ({ name: "x" }) })),
      scopeKinds: ["instance"]
    });

    expect(routingProblems(module)).toStrictEqual([
      `route "GET /${apiVersions[0]}/a" runs action "a.create", which does more than read`
    ]);
  });

  it("reports a body on a method that takes none", () => {
    const routes = [{ ...listRoute, body: pageQuery }];

    expect(routingProblems(unchecked({ groups: [], routes }))).toStrictEqual([
      `route "GET /${apiVersions[0]}/a" declares a body, which its method does not take`
    ]);
  });

  it("reports a query that a route with a body would ignore", () => {
    const routes = [listRoute, { ...listRoute, method: "POST", query: pageQuery } as const];

    expect(routingProblems(unchecked({ groups: [], routes }))).toStrictEqual([
      `route "POST /${apiVersions[0]}/a" has a query and no "input", so the query would be ignored`
    ]);
  });

  it.each([{ respond: () => ({ status: successStatuses.noContent }) }, { response: z.null() }])(
    'reports one of "respond" and "response" without the other',
    (half) => {
      expect(routingProblems(unchecked({ groups: [], routes: [{ ...listRoute, ...half }] }))).toStrictEqual([
        `route "GET /${apiVersions[0]}/a" needs both "respond" and "response"`
      ]);
    }
  );

  it("reports a target param that the path does not have", () => {
    const routes = [{ ...listRoute, target: { kind: "workspace", param: "workspaceId" } }];
    const module = { ...unchecked({ groups: [], routes }), scopeKinds: ["instance", "workspace"] } as const;

    expect(routingProblems(module)).toStrictEqual([
      `route "GET /${apiVersions[0]}/a" takes its target from param "workspaceId", which its path does not have`
    ]);
  });

  it("reports a path param that neither the target nor the input takes", () => {
    const module = defineModule({
      actions,
      name: "a",
      router: defineRouter((router) =>
        router.get("/:workspaceId/:pageId", actions.list, {
          query: pageQuery,
          target: { kind: "workspace", param: "workspaceId" }
        })
      ),
      scopeKinds: ["instance", "workspace"]
    });

    expect(routingProblems(module)).toStrictEqual([
      `route "GET /${apiVersions[0]}/a/:workspaceId/:pageId" does not use param "pageId"`
    ]);
  });

  it.each([
    { kind: "board", problem: 'which module "a" does not list' },
    { kind: "instance", problem: "which has no id" }
  ])("reports a target of kind $kind", ({ kind, problem }) => {
    const module = defineModule({
      actions,
      name: "a",
      router: defineRouter((router) =>
        router.get("/:id", actions.list, { query: pageQuery, target: { kind, param: "id" } })
      ),
      scopeKinds: ["instance"]
    });

    expect(routingProblems(module)).toStrictEqual([
      `route "GET /${apiVersions[0]}/a/:id" takes its target from kind "${kind}", ${problem}`
    ]);
  });

  it("reports a param that a path names twice, also through a group", () => {
    const module = defineModule({
      actions,
      name: "a",
      router: defineRouter((router) =>
        router.group("/:id", (board) => board.get("/pages/:id", actions.list, { input: () => ({ page: 1 }) }))
      ),
      scopeKinds: ["instance"]
    });

    expect(routingProblems(module)).toStrictEqual([
      `route "GET /${apiVersions[0]}/a/:id/pages/:id" names param "id" twice`
    ]);
  });

  it("reports a request schema that JSON Schema cannot express", () => {
    const routes = [{ ...listRoute, query: z.object({ since: z.date() }) }];

    expect(routingProblems(unchecked({ groups: [], routes }))).toStrictEqual([
      `route "GET /${apiVersions[0]}/a" has a query that JSON Schema cannot express: Date cannot be represented in JSON Schema`
    ]);
  });

  it("reports a response schema that JSON Schema cannot express", () => {
    const routes = [
      {
        ...listRoute,
        respond: () => ({ body: "", status: successStatuses.ok }),
        response: z.string().transform((text) => text.length)
      }
    ];

    expect(routingProblems(unchecked({ groups: [], routes }))).toStrictEqual([
      `route "GET /${apiVersions[0]}/a" has a response that JSON Schema cannot express: Transforms cannot be represented in JSON Schema`
    ]);
  });

  it('allows an action input behind "input" that JSON Schema cannot express', () => {
    const dated = { ...createWorkspace, input: z.object({ since: z.date() }), name: "a.list" };
    const route = { action: dated, input: () => ({ since: new Date(0) }), method: "POST", path: "/" } as const;

    expect(
      routingProblems({ actions: { list: dated }, name: "a", router: { groups: [], routes: [route] }, scopeKinds: [] })
    ).toStrictEqual([]);
  });

  it("reports an example that a request schema refuses, also inside it", () => {
    const query = z.object({ page: z.number().meta({ examples: ["first"] }) });

    expect(routingProblems(unchecked({ groups: [], routes: [{ ...listRoute, query }] }))).toStrictEqual([
      `route "GET /${apiVersions[0]}/a" has a query with an example that its schema refuses at "page": Invalid input: expected number, received string`
    ]);
  });

  it("reports an example that is not what a response holds", () => {
    const respond = () => ({ body: true, status: successStatuses.ok });
    const response = z.object({ done: z.stringbool().meta({ example: "yes" }) });

    expect(routingProblems(unchecked({ groups: [], routes: [{ ...listRoute, respond, response }] }))).toStrictEqual([
      `route "GET /${apiVersions[0]}/a" has a response with an example that its schema refuses at "done": Invalid input: expected boolean, received string`
    ]);
  });

  it("sees the example of a stringbool in a request, which its JSON Schema drops", () => {
    const query = z.object({ archived: z.stringbool().meta({ examples: ["maybe"] }) });

    expect(routingProblems(unchecked({ groups: [], routes: [{ ...listRoute, query }] }))).toStrictEqual([
      expect.stringContaining('has a query with an example that its schema refuses at "archived": ')
    ]);
  });

  it("accepts examples that fit: what a request sends and what a response holds", () => {
    const query = z.object({ archived: z.stringbool().meta({ examples: ["yes"] }) });
    const respond = () => ({ body: true, status: successStatuses.ok });
    const response = z
      .object({ done: z.stringbool().meta({ examples: [true] }) })
      .meta({ examples: [{ done: false }] });
    const routes = [{ ...listRoute, query, respond, response }];

    expect(routingProblems(unchecked({ groups: [], routes }))).toStrictEqual([]);
  });

  it("leaves an example behind an async check unchecked, also one that rejects", () => {
    const page = z
      .string()
      .refine(async () => Promise.reject(new Error("no database yet")))
      .meta({ examples: ["1"] });
    const routes = [{ ...listRoute, query: z.object({ page }) }];

    expect(routingProblems(unchecked({ groups: [], routes }))).toStrictEqual([]);
  });
});
