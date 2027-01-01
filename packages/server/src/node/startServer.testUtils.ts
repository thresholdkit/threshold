import type { Nullable } from "@thresholdkit/utilities";

// Starts of a server on a database of the test's own, with a directory for the key of its first owner.
import { type LoginPolicy, loginPolicies, type OwnerPolicy, ownerPolicies } from "@thresholdkit/boot";
import {
  type BootCheck,
  type Composition,
  defineComposition,
  defineModule,
  defineTenancy,
  GATEWAY_SCHEMA,
  INSTANCE_KIND,
  instanceOnly
} from "@thresholdkit/gateway";
import { type TestDatabase, withServerLogin } from "@thresholdkit/postgres-testkit";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { readConfig, settingNames } from "@thresholdkit/settings";
import { type Kysely } from "kysely";
import { EventEmitter } from "node:events";
import { chmod, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, assert } from "vite-plus/test";
import { z } from "zod";

import { startServer } from "./startServer";

const OWNER_DIRECTORY = 0o700;

export type Connection = TestDatabase["connection"];

export const tenancy = defineTenancy({ schema: z.null() });
export const composition = defineComposition({ modules: [], structure: instanceOnly, tenancy });

export const withBootCheck = (bootCheck: BootCheck) =>
  defineComposition({
    modules: [defineModule({ bootCheck, name: "alarm", scopeKinds: [INSTANCE_KIND] })],
    structure: instanceOnly,
    tenancy
  });

// The server logs in with `server`, and with a maintenance login of its own when `maintenance` says so.
export const variablesOf = ({ maintenance, server }: { maintenance?: Connection; server: Connection }) => {
  const url = ({ database, host, port, user }: Connection) => `postgres://${user}@${host}:${port}/${database}`;

  return {
    [settingNames.databasePassword]: server.password,
    [settingNames.databaseUrl]: url(server),
    ...(maintenance && {
      [settingNames.databaseMaintenancePassword]: maintenance.password,
      [settingNames.databaseMaintenanceUrl]: url(maintenance)
    })
  };
};

// The key goes to `keyFile` unless `variables` say another `ROOT_KEY_PATH`.
export type Start = <TenantRef, Kind extends string>(call: {
  app?: Composition<TenantRef, Kind>;
  loginPolicy?: LoginPolicy;
  ownerPolicy?: OwnerPolicy;
  variables: Record<string, string>;
}) => Promise<{
  output: () => string;
  server: Awaited<ReturnType<typeof startServer>>;
}>;

type GatewayTables = {
  instance_owner: { subject: string };
  keys: { expires_at: Nullable<string>; key_hash: Buffer; name: string; revoked_at: Nullable<string> };
};

export const gatewayOf = (db: Kysely<unknown>) => db.withTables<GatewayTables>().withSchema(GATEWAY_SCHEMA);

// How many owners, keys and files there are.
export const madeBy = async ({ db, directory }: { db: TestDatabase["db"]; directory: string }) => {
  const owners = await gatewayOf(db).selectFrom("instance_owner").select("subject").execute();
  const keys = await gatewayOf(db).selectFrom("keys").select("name").execute();

  return { files: await readdir(directory), keys: keys.length, owners: owners.length };
};

// A login with no right on any table, and starts whose servers are stopped before it is dropped.
export const itWithStart = itWithDatabase.extend<{
  directory: string;
  keyFile: string;
  serverLogin: Connection;
  start: Start;
}>({
  // oxlint-disable-next-line no-empty-pattern
  directory: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), "start-"));

    try {
      await use(directory);
    } finally {
      await chmod(directory, OWNER_DIRECTORY);
      await rm(directory, { force: true, recursive: true });
    }
  },
  keyFile: async ({ directory }, use) => use(join(directory, "root.key")),
  serverLogin: async ({ database }, use) =>
    withServerLogin({ database, schemas: [], work: async ({ connection }) => use(connection) }),
  // It names `serverLogin` so that its servers are stopped before the login is dropped.
  // oxlint-disable-next-line no-unused-vars
  start: async ({ keyFile, serverLogin }, use) => {
    const starts: ReturnType<typeof startServer>[] = [];

    await use(async ({ app, loginPolicy = loginPolicies.warn, ownerPolicy = ownerPolicies.onStart, variables }) => {
      const lines: string[] = [];
      const print = (...values: unknown[]) => {
        lines.push(values.join(" "));
      };
      const settings = readConfig([{ [settingNames.rootKeyPath]: keyFile, ...variables }]);
      assert(settings.ok);
      const env = { ...settings.config, port: 0 };
      const output = { error: print, log: print };
      const signals = new EventEmitter();
      const starting =
        app === undefined
          ? startServer({ composition, env, loginPolicy, output, ownerPolicy, signals })
          : startServer({ composition: app, env, loginPolicy, output, ownerPolicy, signals });
      // Kept before it is awaited, so that a test that fails while it is pending still has its server stopped.
      starts.push(starting);
      const server = await starting;

      return { output: () => lines.join("\n"), server };
    });

    // At once, because each stop waits out its grace period.
    const settled = await Promise.allSettled(starts);
    const servers = settled.flatMap((started) => (started.status === "fulfilled" ? [started.value] : []));
    await Promise.all(servers.map(async (server) => server?.stop()));
  }
});

// A start that fails sets the exit code, which would be the one of the test run.
export const resetExitCodeAfterEach = () => {
  afterEach(() => {
    process.exitCode = undefined;
  });
};
