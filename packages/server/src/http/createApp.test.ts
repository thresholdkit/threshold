import { tenancy } from "@thresholdkit/community";
import {
  accessErrors,
  actionClasses,
  createPermissions,
  createScopeKinds,
  defineAction,
  defineActions,
  defineErrors,
  defineOwnerStore,
  createRouter,
  defineStructure,
  defineComposition,
  defineModule,
  type GateRefusal,
  type Notice,
  structureErrors,
  ruleErrors
} from "@thresholdkit/gateway";
import { failureStatuses } from "@thresholdkit/routes";
import { nook, ok, createCommands } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import type { Threshold } from "../instance/createThreshold";

import { bodyLimits } from "./bodyLimits";
import { createApp } from "./createApp";

const pagePermissions = createPermissions("pages", ["manage"]);
const scopeKinds = createScopeKinds(["board"]);
const policy = { permission: pagePermissions.manage };

const NAME_LENGTH = 3;
const ROLE_ID = "00000000-0000-4000-8000-000000000000";
const NEW_ROLE = { name: "auditor", permissions: [], scopeKind: "instance" };
const CHUNK = 1024;
// Over the limit of the routes other than apply, which the 413 cases need.
const OVER_LIMIT = bodyLimits.other + 1;
const statuses = {
  badRequest: 400,
  contentTooLarge: 413,
  created: 201,
  forbidden: 403,
  internalError: 500,
  methodNotAllowed: 405,
  noContent: 204,
  notFound: 404,
  ok: 200,
  unauthorized: 401
} as const;

const text = z.string();
const longText = text.min(NAME_LENGTH);
const nothing = z.object({});
const pageId = z.strictObject({ pageId: text });
const titles = text.array();
const optionalText = text.optional();
const pageInput = z.strictObject({ title: longText });
const pageErrors = defineErrors({
  pageGone: { code: "page_gone", status: failureStatuses.gone, summary: "The page was removed." }
});
const pageActions = defineActions({
  actions: {
    create: defineAction({
      class: actionClasses.management,
      input: pageInput,
      output: z.object({ id: text }),
      policy,
      run: async () => ok({ output: { id: "p1" } }),
      summary: "Creates a page."
    }),
    list: defineAction({
      class: actionClasses.read,
      input: z.strictObject({ limit: optionalText }),
      output: z.object({ titles }),
      policy,
      run: async () => ok({ output: { titles: [] } }),
      summary: "Lists the pages."
    }),
    mine: defineAction({
      class: actionClasses.read,
      input: z.strictObject({}),
      output: nothing,
      policy,
      run: async () => ok({ output: {} }),
      summary: "Lists the caller's pages."
    }),
    publish: defineAction({
      class: actionClasses.operation,
      input: pageId,
      output: nothing,
      policy,
      run: async () => ok({ output: {} }),
      summary: "Publishes a page."
    }),
    read: defineAction({
      class: actionClasses.read,
      errors: [pageErrors.pageGone],
      input: pageId,
      output: z.object({ title: text }),
      policy,
      run: async () => ok({ output: { title: "Plan" } }),
      summary: "Reads a page."
    }),
    remove: defineAction({
      class: actionClasses.management,
      input: pageId,
      output: nothing,
      policy,
      run: async () => ok({ output: {} }),
      summary: "Removes a page."
    })
  },
  commands: createCommands("pages", ["create", "list", "mine", "publish", "read", "remove"])
});

const pageRouter = createRouter((router) =>
  router
    .get("/", pageActions.list)
    .post("/", pageActions.create, {
      body: z.strictObject({ name: longText }),
      input: ({ body }) => ({ title: body.name }),
      respond: ({ id }) => ({ body: { pageId: id }, status: 201 }),
      response: pageId
    })
    // The param is declared before the written segment on purpose.
    .get("/:pageId", pageActions.read, {
      input: ({ params }) => ({ pageId: params.pageId })
    })
    .get("/mine", pageActions.mine)
    .delete("/:pageId", pageActions.remove, {
      input: ({ params }) => ({ pageId: params.pageId }),
      respond: () => ({ status: 204 }),
      response: nothing
    })
    .group("/:pageId/boards/:boardId", { target: { kind: scopeKinds.board, param: "boardId" } }, (board) =>
      board.post("/", pageActions.publish, { input: ({ params }) => ({ pageId: params.pageId }) })
    )
);

const composition = defineComposition({
  modules: [
    defineModule({
      actions: pageActions,
      name: "pages",
      // Never called: the tests stand for the Door.
      owners: {
        [scopeKinds.board]: defineOwnerStore({
          ownedBy: async () => [],
          ownerOf: async () => null,
          transfer: async () => ok(),
          transferAll: async () => []
        })
      },
      permissions: { [pagePermissions.manage]: [scopeKinds.instance] },
      router: pageRouter,
      scopeKinds: scopeKinds.all()
    })
  ],
  structure: defineStructure<null, "board" | "instance">({
    membershipKind: scopeKinds.instance,
    resolve: async () => nook({ code: structureErrors.scopeUnavailable.code }),
    scopeKinds: scopeKinds.all()
  }),
  tenancy
});

type Call = Parameters<Threshold["act"]>[0];
type Answer = Awaited<ReturnType<Threshold["act"]>>;

// Stands for the Door: it refuses before it asks for the input, or lets the request through and runs `result`.
const startApp = ({
  notices = [],
  refusal,
  result
}: {
  notices?: ReadonlyArray<Notice>;
  refusal?: GateRefusal;
  result?: Extract<Answer, { ok: true }>["result"];
} = {}) => {
  const calls: Call[] = [];
  const inputs: unknown[] = [];
  const act = vi.fn<Threshold["act"]>(async (call) => {
    calls.push(call);

    if (refusal) {
      return refusal;
    }

    const read = await call.input();

    if (!read.ok) {
      return ok({ notices, result: read });
    }

    inputs.push(read.input);

    return ok({ notices, result: result ?? ok({ output: { id: "p1", title: "Plan" } }) });
  });
  const onError = vi.fn();
  const app = createApp({
    onError,
    threshold: { act, apply: vi.fn(), composition, ping: vi.fn(), run: vi.fn() }
  });

  return { app, calls, inputs, onError };
};

const json = (body: unknown) => ({
  body: JSON.stringify(body),
  headers: { "Content-Type": "application/json" },
  method: "POST"
});

describe("credential", () => {
  it.each([
    { authorization: "Bearer th_sk_1", credential: "th_sk_1" },
    { authorization: "bearer th_sk_1", credential: "th_sk_1" },
    { authorization: "Bearer   th_sk_1", credential: "th_sk_1" },
    { authorization: "Basic th_sk_1", credential: null },
    { authorization: "th_sk_1", credential: null },
    { authorization: "Bearer", credential: null },
    { authorization: "Bearer one two", credential: null }
  ])("reads $credential from $authorization", async ({ authorization, credential }) => {
    const { app, calls } = startApp();

    await app.request("/v1/pages", { headers: { Authorization: authorization } });

    expect(calls[0]?.credential).toBe(credential);
  });

  it("takes a repeated header as no credential", async () => {
    const { app, calls } = startApp();
    const headers = new Headers({ Authorization: "Bearer one" });
    headers.append("Authorization", "Bearer two");

    await app.request("/v1/pages", { headers });

    expect(calls[0]?.credential).toBeNull();
  });

  it("never takes a key from the query", async () => {
    const { app, calls } = startApp();

    await app.request("/v1/pages?key=th_sk_1&access_token=th_sk_1");

    expect(calls[0]?.credential).toBeNull();
  });

  it("answers 401 with a challenge and does not read the body", async () => {
    const { app } = startApp({ refusal: nook({ code: "unauthenticated" } as const) });
    const request = new Request("http://localhost/v1/pages", json({ name: "Plan" }));
    const response = await app.request(request);

    expect(response.status).toBe(statuses.unauthorized);
    expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect(await response.json()).toStrictEqual({
      code: "unauthenticated",
      message: "The request has no valid API key.",
      requestId: response.headers.get("Threshold-Request-Id")
    });
    expect(request.bodyUsed).toBe(false);
  });
});

describe("target", () => {
  it.each([
    { header: undefined, target: null },
    { header: "instance", target: "instance" },
    { header: "nonsense", target: "nonsense" },
    { header: "", target: "" }
  ])("passes $header on as $target", async ({ header, target }) => {
    const { app, calls } = startApp();

    await app.request("/v1/pages", { headers: header === undefined ? {} : { "Threshold-Target": header } });

    expect(calls[0]?.target).toBe(target);
  });

  it.each([
    { header: undefined, target: "board:b1" },
    { header: "board:b1", target: "board:b1" },
    { header: "instance", target: "board:b1, instance" }
  ])("takes $target from the route with the header $header", async ({ header, target }) => {
    const { app, calls } = startApp();

    await app.request("/v1/pages/p1/boards/b1", {
      headers: header === undefined ? {} : { "Threshold-Target": header },
      method: "POST"
    });

    expect(calls[0]?.target).toBe(target);
  });
});

describe("input", () => {
  it("gives the action what the route maps from the checked body", async () => {
    const { app, inputs } = startApp();

    await app.request("/v1/pages", json({ name: "Plan" }));

    expect(inputs).toStrictEqual([{ title: "Plan" }]);
  });

  it("gives the action of a get its query", async () => {
    const { app, inputs } = startApp();

    await app.request("/v1/pages?limit=2");

    expect(inputs).toStrictEqual([{ limit: "2" }]);
  });

  it.each([
    { fields: [["name"]], path: "/v1/pages", request: json({ name: "x" }), what: "a refused body field" },
    {
      fields: [["secret"]],
      path: "/v1/pages",
      request: json({ name: "Plan", secret: "th_sk_1" }),
      what: "an unknown body field"
    },
    { fields: [[]], path: "/v1/pages", request: { method: "POST" }, what: "a missing body" },
    {
      fields: [],
      path: "/v1/pages",
      request: { ...json({}), body: "{" },
      what: "a body that is not JSON"
    },
    {
      fields: [],
      path: "/v1/pages",
      request: { ...json({}), body: Buffer.from("22ff22", "hex") },
      what: "a body that is not UTF-8"
    },
    {
      fields: [],
      path: "/v1/pages",
      request: { body: '{"name":"Plan"}', headers: { "Content-Type": "text/plain" }, method: "POST" },
      what: "another content type"
    },
    { fields: [["search"]], path: "/v1/pages?search=1", request: {}, what: "an unknown query field" },
    { fields: [["limit"]], path: "/v1/pages?limit=1&limit=2", request: {}, what: "a repeated query field" }
  ])("answers 400 to $what, without a value", async ({ fields, path, request }) => {
    const { app, inputs } = startApp();
    const response = await app.request(path, request);

    expect(response.status).toBe(statuses.badRequest);
    expect(await response.json()).toStrictEqual({
      code: "invalid_input",
      fields,
      message: "The input of the request is not valid.",
      requestId: response.headers.get("Threshold-Request-Id")
    });
    expect(inputs).toStrictEqual([]);
  });

  it("takes a content type with a charset", async () => {
    const { app } = startApp();
    const response = await app.request("/v1/pages", {
      ...json({ name: "Plan" }),
      headers: { "Content-Type": "Application/JSON; charset=utf-8" }
    });

    expect(response.status).toBe(statuses.created);
  });

  const largeBody = `{"name":"${"a".repeat(OVER_LIMIT)}"}`;

  it.each([
    { body: "{}", headers: { "Content-Length": String(OVER_LIMIT) }, what: "says it is too large" },
    { body: largeBody, headers: {}, what: "is too large and says nothing" },
    { body: largeBody, headers: { "Content-Length": "2" }, what: "is larger than it says" }
  ])("answers 413 to a body that $what", async ({ body, headers }) => {
    const { app, inputs } = startApp();
    const response = await app.request("/v1/pages", {
      body,
      headers: { "Content-Type": "application/json", ...headers },
      method: "POST"
    });

    expect(response.status).toBe(statuses.contentTooLarge);
    expect(await response.json()).toMatchObject({
      code: "body_too_large",
      message: "The body of the request is too large."
    });
    expect(inputs).toStrictEqual([]);
  });

  it("stops reading a body at the limit", async () => {
    const { app } = startApp();
    const cancel = vi.fn();
    const endless = new ReadableStream({
      cancel,
      pull: (controller) => controller.enqueue(new Uint8Array(CHUNK))
    });
    const response = await app.request(
      new Request("http://localhost/v1/pages", { body: endless, duplex: "half", method: "POST" })
    );

    expect(response.status).toBe(statuses.contentTooLarge);
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe("answer", () => {
  it("is 200 with the action's output", async () => {
    const { app } = startApp({ result: ok({ output: { titles: ["Plan"] } }) });
    const response = await app.request("/v1/pages");

    expect(response.status).toBe(statuses.ok);
    expect(response.headers.get("Content-Type")).toBe("application/json");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toStrictEqual({ titles: ["Plan"] });
  });

  it("is what the route's respond makes of the output", async () => {
    const { app } = startApp();
    const response = await app.request("/v1/pages", json({ name: "Plan" }));

    expect(response.status).toBe(statuses.created);
    expect(await response.json()).toStrictEqual({ pageId: "p1" });
  });

  it("has no body with 204", async () => {
    const { app } = startApp();
    const response = await app.request("/v1/pages/p1", { method: "DELETE" });

    expect(response.status).toBe(statuses.noContent);
    expect(await response.text()).toBe("");
  });

  it("carries one header for each notice, safe whatever the code is", async () => {
    const { app } = startApp({
      notices: [
        { at: new Date("2030-01-01T00:00:00Z"), code: "trial_ends", severity: "warning" },
        { code: "a; severity=info\r\nX-Injected: 1", severity: "info" }
      ]
    });
    const response = await app.request("/v1/pages");

    expect(response.headers.get("Threshold-Notice")).toBe(
      "trial_ends; severity=warning; at=2030-01-01T00:00:00.000Z, a%3B%20severity%3Dinfo%0D%0AX-Injected%3A%201; severity=info"
    );
    expect(response.headers.get("X-Injected")).toBeNull();
  });

  it("carries a notice whose code has half of a surrogate pair, with the replacement character for it", async () => {
    const { app } = startApp({ notices: [{ code: "seats_\uD800", severity: "info" }] });
    const response = await app.request("/v1/pages");

    expect(response.status).toBe(statuses.ok);
    expect(response.headers.get("Threshold-Notice")).toBe("seats_%EF%BF%BD; severity=info");
  });
});

describe("failures", () => {
  it.each([
    { code: "forbidden", message: "The caller may not do this.", status: 403 },
    { code: "scope_unavailable", message: "The scope of the request is not available.", status: 404 },
    { code: "target_invalid", message: "The target of the request is not valid.", status: 400 },
    { code: "target_missing", message: "The request names no target.", status: 400 },
    { code: "tenant_required", message: "The request needs a target that belongs to a tenant.", status: 400 },
    { code: "unauthenticated", message: "The request has no valid API key.", status: 401 },
    { code: "unknown_action", message: "There is no such action.", status: 500 }
  ] as const)("answers $status to the gate's $code", async ({ code, message, status }) => {
    const { app } = startApp({ refusal: nook({ code }) });
    const response = await app.request("/v1/pages");

    expect(response.status).toBe(status);
    expect(await response.json()).toStrictEqual({
      code,
      message,
      requestId: response.headers.get("Threshold-Request-Id")
    });
  });

  it("answers 403 with the reason and the notices to a refused admission", async () => {
    const { app } = startApp({
      refusal: nook({
        code: "admission_denied",
        notices: [{ code: "seats_full", severity: "critical" }],
        reason: "no_seats"
      } as const)
    });
    const response = await app.request("/v1/pages");

    expect(response.status).toBe(statuses.forbidden);
    expect(response.headers.get("Threshold-Notice")).toBe("seats_full; severity=critical");
    expect(await response.json()).toMatchObject({ code: "admission_denied", reason: "no_seats" });
  });

  it.each([
    {
      code: pageErrors.pageGone.code,
      message: "The page was removed.",
      method: "GET",
      path: "/v1/pages/p1",
      status: 410,
      what: "a module's action"
    },
    {
      code: accessErrors.roleInUse.code,
      message: "The role is still assigned. Remove its assignments first.",
      method: "DELETE",
      path: `/threshold/v1/roles/${ROLE_ID}`,
      status: 409,
      what: "an action of the gateway"
    },
    {
      code: "invalid_input",
      message: "The input of the request is not valid.",
      method: "GET",
      path: "/v1/pages/p1",
      status: 400,
      what: "any action"
    },
    {
      body: NEW_ROLE,
      code: ruleErrors.escalation.code,
      message: "The role holds a permission that the caller does not have.",
      method: "POST",
      path: "/threshold/v1/roles",
      status: 403,
      what: "a grant above the caller's own rights"
    },
    {
      body: NEW_ROLE,
      code: ruleErrors.kindMismatch.code,
      message: "This kind of scope does not fit the request.",
      method: "POST",
      path: "/threshold/v1/roles",
      status: 422,
      what: "a role of another kind"
    },
    {
      body: NEW_ROLE,
      code: ruleErrors.unknownPermission.code,
      message: "The role names a permission that does not exist.",
      method: "POST",
      path: "/threshold/v1/roles",
      status: 422,
      what: "a permission that nothing declares"
    },
    {
      body: NEW_ROLE,
      code: ruleErrors.permissionNotApplicable.code,
      message: "A permission of the role does not apply at the role's kind of scope.",
      method: "POST",
      path: "/threshold/v1/roles",
      status: 422,
      what: "a permission of another kind of scope"
    },
    {
      body: { name: "reader", roleId: ROLE_ID },
      code: accessErrors.expiryInPast.code,
      message: "The expiry time is in the past.",
      method: "POST",
      path: "/threshold/v1/keys",
      status: 422,
      what: "a key that would be expired"
    }
  ])("answers $status to $code of $what", async ({ body, code, message, method, path, status }) => {
    const { app } = startApp({ result: nook({ code }) });
    const response = await app.request(path, {
      body: body && JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      method
    });

    expect(response.status).toBe(status);
    expect(await response.json()).toStrictEqual({
      code,
      message,
      requestId: response.headers.get("Threshold-Request-Id")
    });
  });

  // The types refuse such a code, so only a cast or an untyped caller gets one here.
  it("answers 500 to a code that the action did not declare", async () => {
    const { app, onError } = startApp({ result: nook({ code: accessErrors.roleInUse.code }) });
    const response = await app.request("/v1/pages/p1");

    expect(response.status).toBe(statuses.internalError);
    expect(await response.json()).toMatchObject({ code: "internal_error" });
    expect(onError).toHaveBeenCalledOnce();
  });

  it("answers 500 without the cause and tells onError", async () => {
    const onError = vi.fn();
    const app = createApp({
      onError,
      threshold: {
        act: async () => {
          throw new Error("password authentication failed");
        },
        apply: vi.fn(),
        composition,
        ping: vi.fn(),
        run: vi.fn()
      }
    });
    const response = await app.request("/v1/pages");
    const requestId = response.headers.get("Threshold-Request-Id");

    expect(response.status).toBe(statuses.internalError);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toStrictEqual({
      code: "internal_error",
      message: "An unexpected error happened.",
      requestId
    });
    expect(onError).toHaveBeenCalledExactlyOnceWith({
      error: new Error("password authentication failed"),
      requestId
    });
  });

  it.each([
    {
      onError: () => {
        throw new Error("the listener failed");
      },
      what: "throws"
    },
    { onError: async () => Promise.reject(new Error("the listener failed")), what: "rejects" }
  ])("answers 500 as always to a caller whose onError $what", async ({ onError }) => {
    const app = createApp({
      onError,
      threshold: {
        act: async () => {
          throw new Error("password authentication failed");
        },
        apply: vi.fn(),
        composition,
        ping: vi.fn(),
        run: vi.fn()
      }
    });
    const response = await app.request("/v1/pages");

    expect(response.status).toBe(statuses.internalError);
    expect(await response.json()).toMatchObject({ code: "internal_error" });
  });

  it("answers 500 to an answer that its response schema refuses", async () => {
    const { app, onError } = startApp({ result: ok({ output: { id: 7 } }) });
    const response = await app.request("/v1/pages", json({ name: "Plan" }));

    expect(response.status).toBe(statuses.internalError);
    expect(onError).toHaveBeenCalledOnce();
  });

  it("makes the request id itself", async () => {
    const { app, calls } = startApp();
    const headers = { "Threshold-Request-Id": "forged" };
    const first = await app.request("/v1/pages", { headers });
    const second = await app.request("/v1/pages", { headers });

    expect(first.headers.get("Threshold-Request-Id")).toBe(calls[0]?.requestId);
    expect(first.headers.get("Threshold-Request-Id")).not.toBe("forged");
    expect(second.headers.get("Threshold-Request-Id")).not.toBe(first.headers.get("Threshold-Request-Id"));
  });
});

describe("paths and methods", () => {
  it.each(["/", "/v1", "/v1/pages/", "/v1/pages/p1/boards"])("answers 404 to %s", async (path) => {
    const { app, calls } = startApp();
    const response = await app.request(path);

    expect(response.status).toBe(statuses.notFound);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toStrictEqual({
      code: "not_found",
      message: "There is nothing at this path.",
      requestId: response.headers.get("Threshold-Request-Id")
    });
    expect(calls).toStrictEqual([]);
  });

  it("says what a refused method is", async () => {
    const { app } = startApp();
    const response = await app.request("/v1/pages", { method: "PUT" });

    expect(await response.json()).toMatchObject({
      code: "method_not_allowed",
      message: "The path does not take this method."
    });
  });

  it.each([
    { allow: "GET, HEAD, POST", method: "PUT", path: "/v1/pages" },
    { allow: "POST", method: "GET", path: "/v1/pages/p1/boards/b1" },
    { allow: "POST", method: "HEAD", path: "/v1/pages/p1/boards/b1" },
    { allow: "GET, HEAD, DELETE", method: "OPTIONS", path: "/v1/pages/p1" }
  ])("answers 405 to $method $path with Allow", async ({ allow, method, path }) => {
    const { app, calls } = startApp();
    const response = await app.request(path, { method });

    expect(response.status).toBe(statuses.methodNotAllowed);
    expect(response.headers.get("Allow")).toBe(allow);
    expect(response.headers.get("Threshold-Request-Id")).not.toBeNull();
    expect(calls).toStrictEqual([]);
  });

  it("runs the route of a written segment before that of a param", async () => {
    const { app, calls } = startApp();

    await app.request("/v1/pages/mine");

    expect(calls.map(({ action }) => action)).toStrictEqual([pageActions.mine.name]);
  });

  it("answers a head like its get, without the body", async () => {
    const { app, calls } = startApp();
    const response = await app.request("/v1/pages", { headers: { Authorization: "Bearer k" }, method: "HEAD" });

    expect(response.status).toBe(statuses.ok);
    expect(await response.text()).toBe("");
    expect(calls.map(({ action, credential }) => ({ action, credential }))).toStrictEqual([
      { action: pageActions.list.name, credential: "k" }
    ]);
  });
});
