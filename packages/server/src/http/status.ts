import type { Hono } from "hono";

import { successStatuses } from "@thresholdkit/gateway";
import { MS_PER_SECOND, type Nullable, type UnionOf } from "@thresholdkit/utilities";

import type { AppEnv } from "./answers";

/** What `/status` says of a system. `not_configured` is for an optional one that was not set up. */
export const systemStates = { down: "down", notConfigured: "not_configured", up: "up" } as const;

export type SystemState = UnionOf<typeof systemStates>;

// The systems of a server, each by its name with what asks for its state. A new one is one entry, and its path follows.
export type Systems = Readonly<Record<string, () => Promise<SystemState>>>;

const SERVICE_UNAVAILABLE = 503;
// Far below the wait for a connection, so that a probe of a busy or lost database is answered soon.
const PING_TIMEOUT_MS = MS_PER_SECOND;
// How long an answer about the database is given again.
const CACHE_MS = MS_PER_SECOND;

// Whether the database answers. All requests share one query, also when it does not return: no other one is sent until
// it has.
export const createDatabaseCheck = (ping: () => Promise<void>) => {
  let query: Nullable<Promise<SystemState>> = null;
  let last: Nullable<{ answer: Promise<SystemState>; until: number }> = null;

  const send = async () => {
    try {
      await ping();

      return systemStates.up;
    } catch {
      return systemStates.down;
    } finally {
      query = null;
    }
  };

  const ask = async () => {
    const late = Promise.withResolvers<SystemState>();
    const timer = setTimeout(() => late.resolve(systemStates.down), PING_TIMEOUT_MS);
    const answered = await Promise.race([(query ??= send()), late.promise]);
    clearTimeout(timer);

    return answered;
  };

  return async () => {
    if (last !== null && performance.now() < last.until) {
      return last.answer;
    }

    const entry = { answer: ask(), until: Number.POSITIVE_INFINITY };
    last = entry;
    const answered = await entry.answer;
    entry.until = performance.now() + CACHE_MS;

    return answered;
  };
};

// Only `down` fails: a server without an optional system still does its work.
const codeOf = (states: readonly SystemState[]) =>
  states.includes(systemStates.down) ? SERVICE_UNAVAILABLE : successStatuses.ok;

// `/status` says the state of every system, and `/status/<system>` that of one. No answer says why.
export const addStatus = ({ app, systems }: { app: Hono<AppEnv>; systems: Systems }) => {
  app.get("/status", async (c) => {
    const states = await Promise.all(
      Object.entries(systems).map(async ([name, check]) => [name, await check()] as const)
    );

    return c.json(Object.fromEntries(states), codeOf(states.map(([, state]) => state)));
  });

  for (const [name, check] of Object.entries(systems)) {
    app.get(`/status/${name}`, async (c) => {
      const status = await check();

      return c.json({ status }, codeOf([status]));
    });
  }
};
