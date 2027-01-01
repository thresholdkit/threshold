import { catalogCommands } from "@thresholdkit/engine";
import {
  type ApplyResult,
  defineTenancy,
  defineComposition,
  type GateRefusal,
  instanceOnly,
  type Notice
} from "@thresholdkit/gateway";
import { nook, type Nullable, ok } from "@thresholdkit/utilities";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import type { Threshold } from "../instance/createThreshold";

import { createApp } from "./createApp";

type ApplyMessage =
  Extract<ApplyResult, { ok: true }>["messages"] extends AsyncIterable<infer Message> ? Message : never;

const CHECKSUM_LENGTH = 64;
// More than the 64 KiB of the other routes, and one byte more than the 1 MiB of an apply.
const LARGE_REQUEST = 100_000;
const OVER_LIMIT = 1_048_577;
const statuses = {
  badRequest: 400,
  contentTooLarge: 413,
  forbidden: 403,
  internalError: 500,
  methodNotAllowed: 405,
  notFound: 404,
  ok: 200,
  unauthorized: 401
} as const;

const composition = defineComposition({
  modules: [],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});

const applyRequest = {
  dryRun: false,
  expectedHeadVersion: null,
  files: [{ checksum: "a".repeat(CHECKSUM_LENGTH), migration: "001-first", ops: [] }]
};
const ready = { headVersion: null, type: "ready" } satisfies ApplyMessage;
const failed = {
  code: "internal_error",
  detail: "The migration failed unexpectedly",
  type: "error"
} satisfies ApplyMessage;
const hang = "hang";

type Step = ApplyMessage | Error | typeof hang;

// An apply's messages that a test controls: it hands out each step in turn, and `hang` never arrives.
const toMessages = ({ onReturn, steps }: { onReturn?: Error; steps: readonly Step[] }) => {
  const left = [...steps];
  const next = vi.fn(async (): Promise<IteratorResult<ApplyMessage, void>> => {
    const step = left.shift();

    if (step instanceof Error) {
      throw step;
    }

    if (step === hang) {
      return new Promise(() => {});
    }

    return step === undefined ? { done: true, value: undefined } : { done: false, value: step };
  });
  const stop = vi.fn(async (): Promise<IteratorResult<ApplyMessage, void>> => {
    if (onReturn) {
      throw onReturn;
    }

    return { done: true, value: undefined };
  });

  return { messages: { [Symbol.asyncIterator]: () => ({ next, return: stop }) }, next, stop };
};

type FakeCall =
  | Parameters<Threshold["apply"]>[0]
  | (Omit<Parameters<Threshold["apply"]>[0], "signal"> & { action: string });

// Stands for the Door: it refuses before it asks for the input, or lets the request through and answers with `result`.
const startApp = ({
  notices = [],
  refusal,
  result,
  steps = [ready],
  onReturn
}: {
  notices?: readonly Notice[];
  onReturn?: Error;
  refusal?: GateRefusal;
  result?: unknown;
  steps?: readonly Step[];
} = {}) => {
  const calls: FakeCall[] = [];
  const inputs: unknown[] = [];
  const apply = toMessages({ onReturn, steps });
  const answer = async ({ call, work }: { call: FakeCall; work: unknown }) => {
    calls.push(call);

    if (refusal) {
      return refusal;
    }

    const read = await call.input();

    if (!read.ok) {
      return ok({ notices, result: read });
    }

    inputs.push(read.input);

    return ok({ notices, result: work });
  };
  const onError = vi.fn();
  // The methods are generic in what they answer, which a fake cannot be.
  const threshold = {
    act: async (call: FakeCall) => answer({ call, work: ok({ output: {} }) }),
    apply: async (call: FakeCall) => answer({ call, work: ok({ messages: apply.messages }) }),
    composition,
    ping: vi.fn(),
    run: async (call: FakeCall) => answer({ call, work: result })
  } as unknown as Threshold;
  const app = createApp({ onError, threshold });

  return { app, apply, calls, inputs, onError };
};

const post = (body: string) => ({ body, headers: { "Content-Type": "application/json" }, method: "POST" });
const sendApply = post(JSON.stringify(applyRequest));
const failureOf = async (response: Response) => ({ body: await response.json(), status: response.status });
const requestIdOf = (response: Response) => response.headers.get("Threshold-Request-Id");

// Reads an answer one line at a time, or null at its end. A part may hold some of a line, or several lines.
const lineReader = (response: Response) => {
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let unread = "";
  const read = async (): Promise<Nullable<string>> => {
    const end = unread.indexOf("\n");

    if (end !== -1) {
      const line = unread.slice(0, end + 1);
      unread = unread.slice(end + 1);

      return line;
    }

    const chunk = await reader?.read();

    if (chunk?.value === undefined) {
      return null;
    }

    unread += decoder.decode(chunk.value, { stream: true });

    return read();
  };

  return { cancel: async () => reader?.cancel(), read };
};

describe("GET /threshold/v1/catalog", () => {
  it.each([
    { path: "/threshold/v1/catalog", version: null },
    { path: "/threshold/v1/catalog?version=3", version: 3 }
  ])("reads version $version for $path", async ({ path, version }) => {
    const catalog = { grants: {}, limits: {}, namespaces: {}, plans: {}, version };
    const { app, calls, inputs } = startApp({ result: ok({ catalog }) });
    const response = await app.request(path);

    expect(await failureOf(response)).toStrictEqual({ body: catalog, status: statuses.ok });
    expect(calls).toMatchObject([{ action: catalogCommands.read }]);
    expect(inputs).toStrictEqual([{ version }]);
  });

  it.each([
    { fields: [["version"]], query: "version=latest" },
    { fields: [["version"]], query: "version=" },
    { fields: [["version"]], query: "version=0" },
    { fields: [["version"]], query: "version=99999999999999999999" },
    { fields: [["version"]], query: "version=1&version=2" },
    { fields: [["from"]], query: "from=1" }
  ])("answers 400 to $query", async ({ fields, query }) => {
    const { app, inputs } = startApp();
    const response = await app.request(`/threshold/v1/catalog?${query}`);

    expect(await failureOf(response)).toStrictEqual({
      body: {
        code: "invalid_input",
        fields,
        message: "The input of the request is not valid.",
        requestId: requestIdOf(response)
      },
      status: statuses.badRequest
    });
    expect(inputs).toStrictEqual([]);
  });

  it("answers 401 before it judges the query", async () => {
    const { app } = startApp({ refusal: nook({ code: "unauthenticated" } as const) });
    const response = await app.request("/threshold/v1/catalog?version=latest");

    expect(response.status).toBe(statuses.unauthorized);
  });

  it("answers 404 to version_not_found", async () => {
    const { app } = startApp({ result: nook({ code: "version_not_found" }) });
    const response = await app.request("/threshold/v1/catalog?version=9");

    expect(await failureOf(response)).toStrictEqual({
      body: {
        code: "version_not_found",
        message: "The catalog has no such version.",
        requestId: requestIdOf(response)
      },
      status: statuses.notFound
    });
  });

  // The Door issues every call that it runs, so only a fault of the server can end in this.
  it("answers 500 to unauthorized_call as to any fault of the server, and tells onError", async () => {
    const { app, onError } = startApp({ result: nook({ code: "unauthorized_call" }) });
    const response = await app.request("/threshold/v1/catalog/ledger");
    const requestId = requestIdOf(response);

    expect(await failureOf(response)).toStrictEqual({
      body: { code: "internal_error", message: "An unexpected error happened.", requestId },
      status: statuses.internalError
    });
    expect(onError).toHaveBeenCalledExactlyOnceWith({
      error: new Error('The error "unauthorized_call" is not declared'),
      requestId
    });
  });
});

describe("GET /threshold/v1/catalog/ledger", () => {
  it("answers the ledger", async () => {
    const ledger = [{ catalogVersion: 1, checksum: "a".repeat(CHECKSUM_LENGTH), name: "001-first" }];
    const { app, calls } = startApp({ result: ok({ ledger }) });
    const response = await app.request("/threshold/v1/catalog/ledger");

    expect(await failureOf(response)).toStrictEqual({ body: ledger, status: statuses.ok });
    expect(calls).toMatchObject([{ action: catalogCommands.ledger }]);
  });

  it("answers 400 to a query, which it does not take", async () => {
    const { app } = startApp();
    const response = await app.request("/threshold/v1/catalog/ledger?version=1");

    expect(response.status).toBe(statuses.badRequest);
  });
});

describe("POST /threshold/v1/catalog/apply", () => {
  it("answers 200 with a JSON line for each message, and the notices and request id before them", async () => {
    const { app, apply, inputs } = startApp({
      notices: [{ code: "trial", severity: "info" }],
      steps: [ready, failed]
    });
    const response = await app.request("/threshold/v1/catalog/apply", sendApply);

    expect(response.status).toBe(statuses.ok);
    expect(response.headers.get("Content-Type")).toBe("application/x-ndjson");
    expect(response.headers.get("Threshold-Notice")).toBe("trial; severity=info");
    expect(requestIdOf(response)).not.toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(apply.next).not.toHaveBeenCalled();
    expect(await response.text()).toBe(`${JSON.stringify(ready)}\n${JSON.stringify(failed)}\n`);
    expect(inputs).toStrictEqual([applyRequest]);
  });

  it("asks for a message only when the client has taken the one before", async () => {
    const { app, apply } = startApp({ steps: [ready, failed] });
    const lines = lineReader(await app.request("/threshold/v1/catalog/apply", sendApply));

    await lines.read();

    expect(apply.next).toHaveBeenCalledOnce();
  });

  it("takes a request above the limit of the other routes", async () => {
    const { app } = startApp();
    // White space around JSON is part of it.
    const body = JSON.stringify(applyRequest).padEnd(LARGE_REQUEST);
    const response = await app.request("/threshold/v1/catalog/apply", post(body));

    expect(response.status).toBe(statuses.ok);
  });

  it("answers 413 above its limit", async () => {
    const { app, inputs } = startApp();
    const response = await app.request("/threshold/v1/catalog/apply", post("a".repeat(OVER_LIMIT)));

    expect(await failureOf(response)).toStrictEqual({
      body: {
        code: "body_too_large",
        message: "The body of the request is too large.",
        requestId: requestIdOf(response)
      },
      status: statuses.contentTooLarge
    });
    expect(inputs).toStrictEqual([]);
  });

  it.each([
    { body: "{", fields: [], what: "a body that is not JSON" },
    { body: "{}", fields: [["dryRun"]], what: "a request without dryRun" },
    { body: JSON.stringify({ ...applyRequest, files: [] }), fields: [["files"]], what: "a real run with no file" },
    { body: JSON.stringify({ ...applyRequest, force: true }), fields: [["force"]], what: "an unknown field" }
  ])("answers 400 to $what", async ({ body, fields }) => {
    const { app, inputs } = startApp();
    const response = await app.request("/threshold/v1/catalog/apply", post(body));

    expect(await failureOf(response)).toStrictEqual({
      body: {
        code: "invalid_input",
        fields,
        message: "The input of the request is not valid.",
        requestId: requestIdOf(response)
      },
      status: statuses.badRequest
    });
    expect(inputs).toStrictEqual([]);
  });

  it.each([
    { refusal: nook({ code: "unauthenticated" } as const), status: statuses.unauthorized },
    { refusal: nook({ code: "forbidden" } as const), status: statuses.forbidden },
    {
      refusal: nook({ code: "admission_denied", notices: [], reason: "suspended" } as const),
      status: statuses.forbidden
    }
  ])("answers $status to $refusal.code without reading the body", async ({ refusal, status }) => {
    const { app, apply } = startApp({ refusal });
    const request = new Request("http://localhost/threshold/v1/catalog/apply", sendApply);
    const response = await app.request(request);

    expect(response.status).toBe(status);
    expect(response.headers.get("Content-Type")).toBe("application/json");
    expect(request.bodyUsed).toBe(false);
    expect(apply.next).not.toHaveBeenCalled();
  });

  it.each([
    { leave: async ({ abort }: Leaving) => abort.abort(), what: "the request is aborted" },
    { leave: async ({ lines }: Leaving) => lines.cancel(), what: "the response is cancelled" }
  ])("stops the apply when $what, which is no unexpected error", async ({ leave }) => {
    const { app, apply, calls, onError } = startApp({ steps: [ready, hang] });
    const abort = new AbortController();
    const lines = lineReader(await app.request("/threshold/v1/catalog/apply", { ...sendApply, signal: abort.signal }));

    await lines.read();
    await leave({ abort, lines });

    expect(calls).toMatchObject([{ signal: { aborted: true } }]);
    expect(apply.stop).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });

  it("never starts an apply whose client left while the body was read", async () => {
    const { app, apply, onError } = startApp();
    const abort = new AbortController();
    const body = new ReadableStream({
      pull: (controller) => {
        abort.abort();
        controller.enqueue(new TextEncoder().encode(JSON.stringify(applyRequest)));
        controller.close();
      }
    });
    const response = await app.request(
      new Request("http://localhost/threshold/v1/catalog/apply", {
        ...sendApply,
        body,
        duplex: "half",
        signal: abort.signal
      })
    );

    await expect(response.text()).rejects.toThrow("The apply was cut off");
    expect(apply.next).not.toHaveBeenCalled();
    expect(apply.stop).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });

  it("ends an aborted stream with an error, so it does not look complete", async () => {
    const { app } = startApp({ steps: [ready, hang] });
    const abort = new AbortController();
    const lines = lineReader(await app.request("/threshold/v1/catalog/apply", { ...sendApply, signal: abort.signal }));

    await lines.read();
    abort.abort();

    await expect(lines.read()).rejects.toThrow("The apply was cut off");
  });

  it("sends what it has, then cuts the stream off and tells onError when the apply fails", async () => {
    const failure = new Error("password authentication failed");
    const { app, onError } = startApp({ steps: [failed, failure] });
    const response = await app.request("/threshold/v1/catalog/apply", sendApply);
    const lines = lineReader(response);

    expect(await lines.read()).toBe(`${JSON.stringify(failed)}\n`);
    await expect(lines.read()).rejects.toThrow("The apply was cut off");
    expect(onError).toHaveBeenCalledExactlyOnceWith({ error: failure, requestId: requestIdOf(response) });
  });

  it("tells onError of a failure that shows only when the apply is stopped", async () => {
    const failure = new Error("the rollback failed");
    const { app, onError } = startApp({ onReturn: failure, steps: [ready, hang] });
    const response = await app.request("/threshold/v1/catalog/apply", sendApply);
    const lines = lineReader(response);

    await lines.read();
    await lines.cancel();

    expect(onError).toHaveBeenCalledExactlyOnceWith({ error: failure, requestId: requestIdOf(response) });
  });

  it.each(["/threshold/v1/catalog/apply", "/threshold/v1/roles"])(
    "does not report a body of %s that stops arriving, as when the client goes away",
    async (path) => {
      const { app, onError } = startApp();
      const body = new ReadableStream({ pull: (controller) => controller.error(new Error("aborted")) });
      const response = await app.request(
        new Request(`http://localhost${path}`, { body, duplex: "half", method: "POST" })
      );

      expect(onError).not.toHaveBeenCalled();
      expect(response.status).not.toBe(statuses.internalError);
    }
  );

  it("is the only method of its path", async () => {
    const { app } = startApp();
    const response = await app.request("/threshold/v1/catalog/apply");

    expect(response.status).toBe(statuses.methodNotAllowed);
    expect(response.headers.get("Allow")).toBe("POST");
  });
});

type Leaving = { abort: AbortController; lines: ReturnType<typeof lineReader> };
