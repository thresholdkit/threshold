// The server as it is started, on settings as an operator gives them, with a database behind it.
import { createEnv } from "@t3-oss/env-core";
import { composition } from "@thresholdkit/community";
import { type EngineDB, ENGINE_SCHEMA } from "@thresholdkit/engine";
import { loginPolicies, ownerPolicies, startServer } from "@thresholdkit/server";
import { serverEnv, settingNames } from "@thresholdkit/settings";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi, assert } from "vite-plus/test";

import { transactionsOf } from "./database.testUtils";
import { takePort } from "./port.testUtils";
import { agreeOn, applyRequest } from "./runtime.testUtils";
import { itWithPreparedInstance } from "./setup.testUtils";

const statuses = { ok: 200 } as const;
// The server still takes requests for 5 s after it is told to stop.
const PAST_GRACE_PERIOD = { interval: 250, timeout: 15_000 };

const start = async (variables: Record<string, string>) => {
  const lines: string[] = [];
  const print = (...values: unknown[]) => {
    lines.push(values.join(" "));
  };
  const signals = new EventEmitter();
  const env = createEnv({ ...serverEnv, runtimeEnv: { ...variables } });
  const server = await startServer({
    composition,
    env,
    loginPolicy: loginPolicies.warn,
    output: { error: print, log: print },
    ownerPolicy: ownerPolicies.onStart,
    signals
  });

  return { output: () => lines.join("\n"), server, signals };
};

// A start that fails sets the exit code, which would be the one of the test run.
afterEach(() => {
  process.exitCode = undefined;
});

describe("a server that cannot start", () => {
  it("names the variable of a password file that is not there", async () => {
    const { output, server } = await start({
      [settingNames.databasePasswordFile]: "/no/such/file",
      [settingNames.databaseUrl]: "postgres://app@localhost/db"
    });

    expect(server).toBeUndefined();
    expect(process.exitCode).toBe(1);
    expect(output()).toContain(`${settingNames.databasePasswordFile}: `);
  });

  it("names a missing password once when one login serves and migrates", async () => {
    const { output } = await start({
      [settingNames.databasePasswordFile]: "/no/such/file",
      [settingNames.databaseUrl]: "postgres://app@localhost/db"
    });

    expect(output().split("\n")).toStrictEqual([expect.stringContaining(`${settingNames.databasePasswordFile}: `)]);
  });

  itWithPreparedInstance(
    "does not start, and names the port when the port is taken",
    async ({ instance: { connection } }) => {
      const { database, host, password, port, user } = connection;
      const taken = await takePort();

      try {
        const { output, server } = await start({
          [settingNames.databasePassword]: password,
          [settingNames.databaseUrl]: `postgres://${user}@${host}:${port}/${database}`,
          [settingNames.port]: String(taken.port)
        });

        expect(server).toBeUndefined();
        expect(process.exitCode).toBe(1);
        expect(output()).toContain(`${settingNames.port}: `);
        expect(output()).toContain("EADDRINUSE");
        expect(output()).not.toContain(password);
      } finally {
        await taken.release();
      }
    }
  );
});

describe("the started server", () => {
  itWithPreparedInstance(
    "serves a real key, and on SIGTERM finishes an apply and stops",
    async ({ database, instance: { connection, ownerKey } }) => {
      const { database: name, host, password, port, user } = connection;
      const free = await takePort();
      await free.release();
      const { output, server, signals } = await start({
        [settingNames.databasePassword]: password,
        [settingNames.databaseUrl]: `postgres://${user}@${host}:${port}/${name}`,
        [settingNames.port]: String(free.port)
      });
      const url = `http://127.0.0.1:${free.port}`;
      const headers = { Authorization: `Bearer ${ownerKey}`, "Content-Type": "application/json" };

      try {
        expect(output()).toContain(`Listening on port ${free.port}`);
        const roles = await fetch(`${url}/threshold/v1/roles`, { headers });

        expect(roles.status).toBe(statuses.ok);

        const [file] = applyRequest.files;
        const { agreed } = await agreeOn({
          request: applyRequest,
          send: (body) =>
            fetch(`${url}/threshold/v1/catalog/apply`, { body: JSON.stringify(body), headers, method: "POST" })
        });

        assert(agreed);

        const holder = await database.db.withSchema(ENGINE_SCHEMA).withTables<EngineDB>().startTransaction().execute();
        await holder
          .insertInto("catalog_versions")
          .values({ checksum: file.checksum, migration_name: "held", version: 1 })
          .execute();
        const response = await fetch(`${url}/threshold/v1/catalog/apply`, {
          body: JSON.stringify(agreed),
          headers,
          method: "POST"
        });
        const text = response.text();
        await vi.waitFor(async () =>
          expect(await transactionsOf({ db: database.db, user })).toContainEqual({ waitEventType: "Lock" })
        );

        signals.emit("SIGTERM");
        // It takes no more connections, and the apply is still under way.
        await vi.waitFor(
          async () => expect(fetch(`${url}/status/system`)).rejects.toThrow("fetch failed"),
          PAST_GRACE_PERIOD
        );
        // A further signal joins the stop. It does not start a second one.
        signals.emit("SIGINT");
        await holder.rollback().execute();

        expect(await text).toContain('"status":"success"');
        await server?.stop();
        expect(output()).not.toContain(password);
        expect(output()).not.toContain(ownerKey);
      } finally {
        await server?.stop();
      }
    }
  );
});
