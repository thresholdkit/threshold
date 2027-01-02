// The instance served over a socket, against PostgreSQL: what a client that leaves or reads slowly holds, and what the
// status says about the database.
import { type EngineDB, ENGINE_SCHEMA } from "@thresholdkit/engine";
import { createApp, type ServedApp, serveApp, type Threshold } from "@thresholdkit/server";
import { once } from "node:events";
import { connect } from "node:net";
import { assert, describe, expect, vi } from "vite-plus/test";

import { itWithOwnedInstance, transactionsOf } from "./database.testUtils";
import { startProxy } from "./proxy.testUtils";
import { agreeOn, applyRequest, startTestThreshold } from "./runtime.testUtils";

const statuses = { ok: 200, unavailable: 503 } as const;
// More than the pool of an instance holds.
const REQUESTS_OVER_POOL = 12;
const PROBES = 20;
// A ping gives its query up after 5 s, so a close that waits for that does not end in time.
const BEFORE_QUERY_IS_GIVEN_UP_MS = 4000;
// Past the second for which an answer about the database is kept.
const PAST_A_SECOND = { interval: 250, timeout: 10_000 };

type Served = {
  authorization: { Authorization: string };
  onError: ReturnType<typeof vi.fn>;
  proxy: Awaited<ReturnType<typeof startProxy>>;
  server: ServedApp;
  // The signal of each apply that the server has started.
  signals: AbortSignal[];
  threshold: Threshold;
  transactions: () => ReturnType<typeof transactionsOf>;
  url: string;
};

const itWithServer = itWithOwnedInstance.extend<{ served: Served }>({
  served: async ({ database, instance: { connection, ownerKey } }, use) => {
    const proxy = await startProxy(connection);
    const threshold = await startTestThreshold({ ...connection, host: "127.0.0.1", port: proxy.port });
    const signals: AbortSignal[] = [];
    const apply: Threshold["apply"] = async (call) => {
      signals.push(call.signal);

      return threshold.apply(call);
    };
    const onError = vi.fn();
    const draining = new AbortController();
    const server = await serveApp({
      app: createApp({
        isDraining: () => draining.signal.aborted,
        onError,
        threshold: { ...threshold, apply }
      }),
      draining,
      gracePeriodMs: 0,
      onError,
      port: 0,
      threshold
    });

    try {
      await use({
        authorization: { Authorization: `Bearer ${ownerKey}` },
        onError,
        proxy,
        server,
        signals,
        threshold,
        transactions: () => transactionsOf({ db: database.db, user: connection.user }),
        url: `http://127.0.0.1:${server.port}`
      });
    } finally {
      proxy.restore();
      await server.stop();
      await proxy.stop();
    }
  }
});

const readiness = async (url: string) => {
  const response = await fetch(`${url}/status`);

  return { body: await response.text(), status: response.status };
};
const isReady = { body: JSON.stringify({ db: "up", requests: "up", system: "up" }), status: statuses.ok };
const notReady = { body: JSON.stringify({ db: "down", requests: "up", system: "up" }), status: statuses.unavailable };

const allOk = Array(REQUESTS_OVER_POOL).fill(statuses.ok);
const statusesOf = async (requests: Promise<Response>[]) => {
  const responses = await Promise.all(requests);

  return responses.map(({ status }) => status);
};

// Requests that wait for the database on every connection of the pool, and some that wait for a connection. New
// connections still work, as with a database that is only busy.
const fillPool = async ({ authorization, proxy, url }: Served) => {
  const request = async () => fetch(`${url}/threshold/v1/roles`, { headers: authorization });
  const send = () => Array.from({ length: REQUESTS_OVER_POOL }, request);
  await Promise.all(send());
  proxy.stallOpen();

  return send();
};

const ledgerOf = async ({ authorization, url }: Served) => {
  const response = await fetch(`${url}/threshold/v1/catalog/ledger`, { headers: authorization });

  return response.json();
};

const agreedOver = async ({ authorization, url }: Served) => {
  const { agreed } = await agreeOn({
    request: applyRequest,
    send: (body) =>
      fetch(`${url}/threshold/v1/catalog/apply`, {
        body: JSON.stringify(body),
        headers: { ...authorization, "Content-Type": "application/json" },
        method: "POST"
      })
  });

  assert(agreed);

  return JSON.stringify(agreed);
};

describe("an apply over a socket", () => {
  itWithServer("rolls back when its client disconnects before the commit", async ({ database, served }) => {
    const [file] = applyRequest.files;
    const body = await agreedOver(served);
    // Takes the version that the apply will write, so that the apply waits in its transaction until the rollback.
    const holder = await database.db.withSchema(ENGINE_SCHEMA).withTables<EngineDB>().startTransaction().execute();
    await holder
      .insertInto("catalog_versions")
      .values({ checksum: file.checksum, migration_name: "held", version: 1 })
      .execute();
    const abort = new AbortController();
    const response = await fetch(`${served.url}/threshold/v1/catalog/apply`, {
      body,
      headers: { ...served.authorization, "Content-Type": "application/json" },
      method: "POST",
      signal: abort.signal
    });
    const read = response.text().catch(() => null);

    await vi.waitFor(async () => expect(await served.transactions()).toContainEqual({ waitEventType: "Lock" }));
    abort.abort();
    await vi.waitFor(() => expect(served.signals.at(-1)?.aborted).toBe(true));
    await holder.rollback().execute();

    expect(await read).toBeNull();
    await vi.waitFor(async () => expect(await served.transactions()).toStrictEqual([]));
    expect(await ledgerOf(served)).toStrictEqual([]);
    expect(served.onError).not.toHaveBeenCalled();
  });

  itWithServer("commits and holds no transaction while its client does not read", async ({ served }) => {
    const body = await agreedOver(served);
    const socket = connect(served.server.port, "127.0.0.1");
    await once(socket, "connect");
    socket.pause();
    socket.write(
      [
        "POST /threshold/v1/catalog/apply HTTP/1.1",
        "Host: localhost",
        `Authorization: ${served.authorization.Authorization}`,
        "Content-Type: application/json",
        `Content-Length: ${body.length}`,
        "",
        body
      ].join("\r\n")
    );

    await vi.waitFor(async () => expect(await ledgerOf(served)).toHaveLength(1));
    await vi.waitFor(async () => expect(await served.transactions()).toStrictEqual([]));
    socket.destroy();
    expect(served.onError).not.toHaveBeenCalled();
  });
});

describe("GET /status with a database", () => {
  itWithServer("is 503 while the database is gone and 200 again once it is back", async ({ served }) => {
    expect(await readiness(served.url)).toStrictEqual(isReady);

    served.proxy.lose();

    await vi.waitFor(async () => expect(await readiness(served.url)).toStrictEqual(notReady), PAST_A_SECOND);
    served.proxy.restore();
    await vi.waitFor(async () => expect(await readiness(served.url)).toStrictEqual(isReady), PAST_A_SECOND);
  });

  itWithServer(
    "is 503 for a stalled database, with one connection for all requests, and recovers",
    async ({ served }) => {
      served.proxy.stall();
      const before = served.proxy.opened();

      const answers = await Promise.all(Array.from({ length: PROBES }, async () => readiness(served.url)));

      expect(new Set(answers.map(({ status }) => status))).toStrictEqual(new Set([statuses.unavailable]));
      expect(served.proxy.opened() - before).toBeLessThanOrEqual(1);

      served.proxy.restore();
      await vi.waitFor(async () => expect(await readiness(served.url)).toStrictEqual(isReady), PAST_A_SECOND);
    }
  );

  itWithServer("is 200 while requests hold every connection of the pool", async ({ served }) => {
    const waiting = await fillPool(served);

    expect(await readiness(served.url)).toStrictEqual(isReady);

    served.proxy.restore();
    expect(await statusesOf(waiting)).toStrictEqual(allOk);
  });

  itWithServer("is 503 when the database stalls while the pool is full", async ({ served }) => {
    const waiting = await fillPool(served);
    served.proxy.stall();

    expect(await readiness(served.url)).toStrictEqual(notReady);

    served.proxy.restore();
    expect(await statusesOf(waiting)).toStrictEqual(allOk);
    await vi.waitFor(async () => expect(await readiness(served.url)).toStrictEqual(isReady), PAST_A_SECOND);
  });
});

describe("the connection that asks the database", () => {
  itWithServer("is dropped when its query never returns, and the next ping gets another", async ({ served }) => {
    await served.threshold.ping();
    served.proxy.stallOpen();

    await expect(served.threshold.ping()).resolves.toMatchObject({ ok: false });
    await expect(served.threshold.ping()).resolves.toStrictEqual({ ok: true });
  });

  itWithServer(
    "does not hold close while a ping hangs",
    async ({ served }) => {
      await served.threshold.ping();
      served.proxy.stall();
      const hanging = expect(served.threshold.ping()).resolves.toMatchObject({ ok: false });
      await vi.waitFor(() => expect(served.proxy.holding()).toBe(true));

      await served.threshold.close();

      await hanging;
    },
    BEFORE_QUERY_IS_GIVEN_UP_MS
  );
});
