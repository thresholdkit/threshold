import {
  actionClasses,
  createPermissions,
  defineAction,
  defineActions,
  defineTenancy,
  defineComposition,
  defineModule,
  createRouter,
  instanceOnly,
  INSTANCE_KIND
} from "@thresholdkit/gateway";
import { nook, ok, createCommands } from "@thresholdkit/utilities";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import type { PingResult } from "../instance/createPing";
import type { AppEnv } from "./answers";

import { createApp } from "./createApp";
import { addStatus, systemStates } from "./status";

// Past the second that a probe waits for the database, and past the second that its answer is kept.
const PAST_A_SECOND = 1001;
const statuses = { internalError: 500, methodNotAllowed: 405, notFound: 404, ok: 200, unavailable: 503 } as const;

// A module that is named like the status routes: its routes stay under the API version.
const createNamedModule = (name: string) => {
  const permissions = createPermissions(name, ["read"]);

  const actions = defineActions({
    actions: {
      read: defineAction({
        class: actionClasses.read,
        input: z.strictObject({}),
        output: z.object({}),
        policy: { permission: permissions.read },
        run: async () => ok({ output: {} }),
        summary: "Reads."
      })
    },
    commands: createCommands(name, ["read"])
  });

  return defineModule({
    actions,
    name,
    permissions: { [permissions.read]: [INSTANCE_KIND] },
    router: createRouter((router) => router.get("/", actions.read)),
    scopeKinds: [INSTANCE_KIND]
  });
};
const composition = defineComposition({
  modules: [createNamedModule("status")],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});

const answers = async (): Promise<PingResult> => ok();

const startApp = ({ draining = false, ping = answers } = {}) => {
  const door = { act: vi.fn(), apply: vi.fn(), run: vi.fn() };
  const pinged = vi.fn(ping);
  const app = createApp({
    isDraining: () => draining,
    onError: vi.fn(),
    threshold: { ...door, composition, ping: pinged }
  });
  const ask = async (path: string) => {
    const response = await app.request(path);

    return { body: await response.text(), status: response.status };
  };

  return { app, ask, door, pinged };
};

const fail = async (): Promise<PingResult> =>
  nook({ cause: new Error("password authentication failed for user secret_login") });
const hang = () => new Promise<PingResult>(() => {});
const answer = ({ body, status }: { body: Record<string, string>; status: number }) => ({
  body: JSON.stringify(body),
  status
});
const isUp = answer({ body: { status: "up" }, status: statuses.ok });
const isDown = answer({ body: { status: "down" }, status: statuses.unavailable });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /status", () => {
  it("is 200 without a key with every system up", async () => {
    const { ask, door } = startApp();

    expect(await ask("/status")).toStrictEqual(
      answer({ body: { db: "up", requests: "up", system: "up" }, status: statuses.ok })
    );
    expect(door.act).not.toHaveBeenCalled();
  });

  it("is 503 and names the database, but no cause, when the database refuses", async () => {
    const { ask } = startApp({ ping: fail });

    expect(await ask("/status")).toStrictEqual(
      answer({ body: { db: "down", requests: "up", system: "up" }, status: statuses.unavailable })
    );
  });

  it("is 503 while the process drains", async () => {
    const { ask } = startApp({ draining: true });

    expect(await ask("/status")).toStrictEqual(
      answer({ body: { db: "up", requests: "down", system: "up" }, status: statuses.unavailable })
    );
  });

  // No system of a server is optional yet, so one is given here.
  it("is 200 with a system that was not set up", async () => {
    const app = new Hono<AppEnv>();
    addStatus({ app, systems: { cache: async () => systemStates.notConfigured, db: async () => systemStates.up } });

    const response = await app.request("/status");

    expect(response.status).toBe(statuses.ok);
    expect(await response.json()).toStrictEqual({ cache: "not_configured", db: "up" });
  });

  it("takes no other method", async () => {
    const { app } = startApp();
    const response = await app.request("/status", { method: "POST" });

    expect(response.status).toBe(statuses.methodNotAllowed);
  });

  it("is not a path that a module can take", () => {
    expect(composition.router.getRoutes().flatMap(({ path }) => (path.startsWith("/v1/") ? [path] : []))).toStrictEqual(
      ["/v1/status"]
    );
  });
});

describe("GET /status/<system>", () => {
  it("is 200 for the process while the database is lost, and does not ask it", async () => {
    const { ask, pinged } = startApp({ ping: fail });

    expect(await ask("/status/system")).toStrictEqual(isUp);
    expect(pinged).not.toHaveBeenCalled();
  });

  it("is 200 for the process while it drains", async () => {
    const { ask } = startApp({ draining: true });

    expect(await ask("/status/system")).toStrictEqual(isUp);
  });

  it("is 503 for new requests while the process drains", async () => {
    const { ask } = startApp({ draining: true });

    expect(await ask("/status/requests")).toStrictEqual(isDown);
  });

  it("is 200 for a database that answers, also while the process drains", async () => {
    const { ask } = startApp({ draining: true });

    expect(await ask("/status/db")).toStrictEqual(isUp);
  });

  it("answers not_found for a system that there is not", async () => {
    const { app } = startApp();
    const response = await app.request("/status/cache");

    expect(response.status).toBe(statuses.notFound);
    expect(await response.json()).toMatchObject({ code: "not_found" });
  });
});

describe("the check of the database", () => {
  it("does not wait for a database that does not answer", async () => {
    const { ask } = startApp({ ping: hang });
    const asked = ask("/status/db");
    await vi.advanceTimersByTimeAsync(PAST_A_SECOND);

    expect(await asked).toStrictEqual(isDown);
  });

  it("asks once for the requests that come at the same time", async () => {
    const { ask, pinged } = startApp();
    const answers = await Promise.all([ask("/status/db"), ask("/status/db"), ask("/status")]);

    expect(answers.map(({ status }) => status)).toStrictEqual([statuses.ok, statuses.ok, statuses.ok]);
    expect(pinged).toHaveBeenCalledOnce();
  });

  it("gives an answer again for a second, and then asks again", async () => {
    const { ask, pinged } = startApp();
    await ask("/status/db");
    await ask("/status/db");

    expect(pinged).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(PAST_A_SECOND);
    await ask("/status/db");

    expect(pinged).toHaveBeenCalledTimes(2);
  });

  it("asks again a second after an unexpected error", async () => {
    const ping = vi.fn(answers).mockRejectedValueOnce(new Error("A bug."));
    const { ask } = startApp({ ping });

    expect(await ask("/status/db")).toMatchObject({ status: statuses.internalError });

    await vi.advanceTimersByTimeAsync(PAST_A_SECOND);

    expect(await ask("/status/db")).toStrictEqual(isUp);
  });

  it("sends no second query while one has not returned", async () => {
    const { ask, pinged } = startApp({ ping: hang });

    const first = ask("/status/db");
    await vi.advanceTimersByTimeAsync(PAST_A_SECOND);
    await first;
    await vi.advanceTimersByTimeAsync(PAST_A_SECOND);
    const second = ask("/status/db");
    await vi.advanceTimersByTimeAsync(PAST_A_SECOND);

    expect(await second).toStrictEqual(isDown);
    expect(pinged).toHaveBeenCalledOnce();
  });
});
