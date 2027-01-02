import { inspect } from "node:util";
import { describe, expect, vi } from "vite-plus/test";

import type { Structure } from "../structure/structure";

import { createThreshold } from "../client/createThreshold";
import { ThresholdError } from "../client/thresholdError";
import { catalogOf, itWithCatalogServer, startCatalogServer } from "./catalogServer.testUtils";

const key = "thr_secret-key";
const TIMEOUT_MS = 30_000;
const structure = { grants: { sso: { type: "boolean" } }, version: 1 } as const satisfies Structure;

const clientOf = (host: string) => createThreshold({ host, key, structure });

const failureOf = async (work: () => unknown) => {
  try {
    await work();
  } catch (error) {
    return error;
  }

  throw new Error("Nothing was thrown.");
};

// Everything of an error that a log can show.
const printed = (error: unknown) => {
  const { cause, message, stack } = error as Error;

  return [message, stack, inspect(cause), inspect(error, { depth: 10, showHidden: true }), JSON.stringify(error)].join(
    "\n"
  );
};

describe("the request for the catalog", () => {
  itWithCatalogServer("sends the key, and no target when none is set", async ({ server }) => {
    await clientOf(server.host).grants();

    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.url).toBe("/threshold/v1/catalog");
    expect(server.requests[0]?.headers).toMatchObject({
      accept: "application/json",
      authorization: "Bearer thr_secret-key"
    });
    expect(server.requests[0]?.headers).not.toHaveProperty("threshold-target");
  });

  itWithCatalogServer("sends the target when it is set", async ({ server }) => {
    await createThreshold({ host: server.host, key, structure, target: "instance:main" }).grants();

    expect(server.requests[0]?.headers).toMatchObject({ "threshold-target": "instance:main" });
  });

  itWithCatalogServer("keeps the path of the host, with or without a trailing slash", async ({ server }) => {
    await clientOf(`${server.host}/behind/proxy/`).grants();
    await clientOf(`${server.host}/behind/proxy`).grants();

    expect(server.requests.map(({ url }) => url)).toStrictEqual([
      "/behind/proxy/threshold/v1/catalog",
      "/behind/proxy/threshold/v1/catalog"
    ]);
  });

  itWithCatalogServer("reads the catalog anew on each call", async ({ server }) => {
    const th = clientOf(server.host);
    await th.grants();
    server.answer = catalogOf({ sso: { type: "boolean" } });

    expect(await th.grants()).toStrictEqual([{ key: "sso", type: "boolean" }]);
  });

  itWithCatalogServer(
    "reads a catalog with plans and unknown fields, without what it cannot read",
    async ({ server }) => {
      server.answer = {
        body: `{"version":7,"plans":{"pro":{}},"extra":true,"grants":{
        "theme":{"type":"text","pattern":"a"},
        "__proto__":{"type":"boolean","since":3},
        "Zone":{"type":"boolean"},
        "ratio":{"type":"number","valueType":"fraction","min":null,"max":null},
        "days":{"type":"number","valueType":"integer"},
        "tier":{"type":"enum"},
        "flag":true
      }}`
      };

      expect(await clientOf(server.host).grants()).toStrictEqual([
        { key: "Zone", type: "boolean" },
        { key: "__proto__", type: "boolean" }
      ]);
    }
  );

  itWithCatalogServer("passes on the code, request id and status of a refusal", async ({ server }) => {
    server.answer = {
      body: JSON.stringify({ code: "a_newer_code", message: "Refused.", requestId: "request-1" }),
      status: 403
    };

    await expect(clientOf(server.host).grants()).rejects.toMatchObject({
      code: "a_newer_code",
      message: "Refused.",
      requestId: "request-1",
      status: 403
    });
  });

  itWithCatalogServer("takes the request id from the header when the body has none", async ({ server }) => {
    server.answer = {
      body: JSON.stringify({ code: "unauthenticated" }),
      headers: { "Threshold-Request-Id": "request-2" },
      status: 401
    };

    await expect(clientOf(server.host).grants()).rejects.toMatchObject({
      code: "unauthenticated",
      requestId: "request-2",
      status: 401
    });
  });

  itWithCatalogServer.for([
    { answer: { body: "<html>Bad gateway</html>", status: 502 }, name: "an HTML error page", status: 502 },
    { answer: { body: '{"message":"no code"}', status: 500 }, name: "a body without a code", status: 500 },
    { answer: { body: '{"grants":' }, name: "broken JSON", status: 200 },
    { answer: { body: '{"version":1}' }, name: "no grants", status: 200 },
    { answer: { body: '{"grants":[],"version":1}' }, name: "grants in a list", status: 200 }
  ])("is invalid_response for $name", async ({ answer, status }, { server }) => {
    server.answer = answer;

    await expect(clientOf(server.host).grants()).rejects.toMatchObject({ code: "invalid_response", status });
  });

  itWithCatalogServer("does not send the key on to where a redirect points", async ({ server }) => {
    const { server: elsewhere, stop } = await startCatalogServer();
    server.answer = { body: "", headers: { Location: `${elsewhere.host}/threshold/v1/catalog` }, status: 307 };

    try {
      await expect(clientOf(server.host).grants()).rejects.toMatchObject({ code: "invalid_response", status: 307 });
      expect(elsewhere.requests).toStrictEqual([]);
    } finally {
      await stop();
    }
  });

  itWithCatalogServer("is unreachable for a closed port", async () => {
    const { server, stop } = await startCatalogServer();
    await stop();

    await expect(clientOf(server.host).grants()).rejects.toMatchObject({
      code: "unreachable",
      message: "The server could not be reached (ECONNREFUSED).",
      requestId: null,
      status: null
    });
  });

  itWithCatalogServer("keeps the request id and status of an answer that breaks off", async ({ server }) => {
    server.answer = {
      body: "{}",
      headers: { "Content-Length": "100", "Threshold-Request-Id": "request-4" },
      isCutOff: true
    };

    await expect(clientOf(server.host).grants()).rejects.toMatchObject({
      code: "unreachable",
      message: expect.stringContaining("The answer of the server broke off"),
      requestId: "request-4",
      status: 200
    });
  });

  itWithCatalogServer("is unreachable after 30 seconds without an answer", async ({ server }) => {
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(AbortSignal.abort(new DOMException("Timed out.", "TimeoutError")));

    try {
      await expect(clientOf(server.host).grants()).rejects.toMatchObject({
        code: "unreachable",
        message: "The server did not answer in 30 s."
      });
      expect(timeout).toHaveBeenCalledWith(TIMEOUT_MS);
    } finally {
      timeout.mockRestore();
    }
  });
});

describe("the key", () => {
  itWithCatalogServer.for([
    { answer: { body: `no key ${key}`, status: 502 }, name: "a page that quotes it" },
    { answer: { body: `${key} is not JSON` }, name: "a success that quotes it" },
    {
      answer: {
        body: JSON.stringify({ code: `bad_${key}`, message: `Unknown key ${key}.`, requestId: key }),
        status: 401
      },
      name: "a refusal that quotes it"
    },
    {
      answer: { body: "{}", headers: { "Threshold-Request-Id": key }, status: 500 },
      name: "a header that quotes it"
    }
  ])("is in no error after $name", async ({ answer }, { server }) => {
    server.answer = answer;

    const error = await failureOf(async () => clientOf(server.host).grants());

    expect(error).toBeInstanceOf(ThresholdError);
    expect(printed(error)).not.toContain(key);
  });

  itWithCatalogServer("is in no error of a request that fetch fails", async ({ server }) => {
    const fetching = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new TypeError(`Bad header: Bearer ${key}`, { cause: new Error(`Bearer ${key}`) }));

    try {
      const error = await failureOf(async () => clientOf(server.host).grants());

      expect(error).toMatchObject({ code: "unreachable" });
      expect(printed(error)).not.toContain(key);
    } finally {
      fetching.mockRestore();
    }
  });

  itWithCatalogServer("is not shown by the client or a reference", async ({ server }) => {
    const th = clientOf(server.host);

    for (const value of [th, th.grant("sso")]) {
      expect(inspect(value, { depth: 10, showHidden: true })).not.toContain(key);
      expect(JSON.stringify(value)).not.toContain(key);
    }
  });
});
