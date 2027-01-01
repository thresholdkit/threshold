import { defineComposition, defineTenancy, instanceOnly } from "@thresholdkit/gateway";
import { ok } from "@thresholdkit/utilities";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { createApp } from "../http/createApp";
import { type ServedApp, serveApp } from "./serveApp";

const statuses = { unavailable: 503 } as const;
const GRACE_MS = 500;
const CUT_MS = 200;
const SETTLE_MS = 100;

const served: ServedApp[] = [];
const composition = defineComposition({
  modules: [],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});

// An app with one route that answers when `release` is called.
const startServing = async (options: { gracePeriodMs?: number; stopTimeoutMs?: number } = {}) => {
  const draining = new AbortController();
  const arrived = Promise.withResolvers<void>();
  const work = Promise.withResolvers<void>();
  const close = vi.fn(async () => {});
  const app = createApp({
    isDraining: () => draining.signal.aborted,
    onError: vi.fn(),
    threshold: {
      act: vi.fn(),
      apply: vi.fn(),
      composition,
      ping: async () => ok(),
      run: vi.fn()
    }
  });
  app.get("/work", async (c) => {
    arrived.resolve();
    await work.promise;

    return c.body("done");
  });
  const server = await serveApp({
    app,
    draining,
    gracePeriodMs: 0,
    onError: vi.fn(),
    port: 0,
    threshold: { close },
    ...options
  });
  served.push(server);

  return { arrived: arrived.promise, close, release: work.resolve, server, url: `http://127.0.0.1:${server.port}` };
};

afterEach(async () => {
  await Promise.all(served.splice(0).map(async (server) => server.stop()));
});

describe("a stop", () => {
  it("says that it is draining while it still takes requests, and closes their connections", async () => {
    const { server, url } = await startServing({ gracePeriodMs: GRACE_MS });

    const stopped = server.stop();
    const response = await fetch(`${url}/status/requests`);

    expect(response.status).toBe(statuses.unavailable);
    expect(await response.json()).toStrictEqual({ status: "down" });
    expect(response.headers.get("Connection")).toBe("close");
    await stopped;
  });

  it("lets a request under way finish, and closes the instance only then", async () => {
    const { arrived, close, release, server, url } = await startServing();
    const response = fetch(`${url}/work`);
    await arrived;

    const stopped = server.stop();
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    expect(close).not.toHaveBeenCalled();
    release();

    const answer = await response;
    expect(await answer.text()).toBe("done");
    await stopped;
    expect(close).toHaveBeenCalledOnce();
  });

  it("cuts work that never ends at the timeout, and closes the instance", async () => {
    const { arrived, close, release, server, url } = await startServing({ stopTimeoutMs: CUT_MS });
    const refused = expect(fetch(`${url}/work`)).rejects.toThrow("fetch failed");
    await arrived;

    await server.stop();

    await refused;
    expect(close).toHaveBeenCalledOnce();
    release();
  });

  it("is one stop when it is asked for twice", async () => {
    const { close, server } = await startServing();

    const stopped = server.stop();

    expect(server.stop()).toBe(stopped);
    await stopped;
    expect(close).toHaveBeenCalledOnce();
  });
});
