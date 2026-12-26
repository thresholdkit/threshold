// The server as it is started, on settings as an operator gives them, with a database behind it.
import { type EngineDB, ENGINE_SCHEMA } from "@thresholdkit/engine";
import { settingNames, startServer } from "@thresholdkit/server";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vite-plus/test";

import { composition } from "./composition";
import { itWithOwnedInstance, transactionsOf } from "./database.testUtils";
import { takePort } from "./port.testUtils";
import { applyRequest } from "./runtime.testUtils";

const SECRET = "not-to-be-printed";
const statuses = { ok: 200 } as const;
// The server still takes requests for 5 s after it is told to stop.
const PAST_GRACE_PERIOD = { interval: 250, timeout: 15_000 };

const start = async (env: Record<string, string>) => {
  const lines: string[] = [];
  const print = (...values: unknown[]) => {
    lines.push(values.join(" "));
  };
  const signals = new EventEmitter();
  const server = await startServer({ composition, output: { error: print, log: print }, signals, sources: [env] });

  return { output: () => lines.join("\n"), server, signals };
};

describe("settings that are wrong", () => {
  it.each<{ env: Record<string, string>; named: string; what: string }>([
    {
      env: { [settingNames.databaseUrl]: `postgres://app:${SECRET}@localhost/db?sslmode=${SECRET}` },
      named: settingNames.databaseUrl,
      what: "a URL with an unknown sslmode"
    },
    {
      env: {
        [settingNames.databasePasswordFile]: "/no/such/file",
        [settingNames.databaseUrl]: "postgres://app@localhost/db"
      },
      named: settingNames.databasePasswordFile,
      what: "a password file that is not there"
    }
  ])("does not start, and names the setting for $what", async ({ env, named }) => {
    const { output, server } = await start(env);

    expect(server).toBeUndefined();
    expect(output()).toContain(`${named}: `);
    expect(output()).not.toContain(SECRET);
  });

  it("does not start, and names the port when the port is taken", async () => {
    const taken = await takePort();

    try {
      const { output, server } = await start({
        [settingNames.databaseUrl]: `postgres://app:${SECRET}@localhost/db`,
        [settingNames.port]: String(taken.port)
      });

      expect(server).toBeUndefined();
      expect(output()).toContain(`${settingNames.port}: `);
      expect(output()).toContain("EADDRINUSE");
      expect(output()).not.toContain(SECRET);
    } finally {
      await taken.release();
    }
  });
});

describe("the started server", () => {
  itWithOwnedInstance(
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
        const holder = await database.db.withSchema(ENGINE_SCHEMA).withTables<EngineDB>().startTransaction().execute();
        await holder
          .insertInto("catalog_versions")
          .values({ checksum: file.checksum, migration_name: "held", version: 1 })
          .execute();
        const response = await fetch(`${url}/threshold/v1/catalog/apply`, {
          body: JSON.stringify(applyRequest),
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
