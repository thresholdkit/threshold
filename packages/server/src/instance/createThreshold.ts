import { ENGINE_SCHEMA, defineEngine } from "@thresholdkit/engine";
import { type Composition, type Door, defineDoor, type Structure } from "@thresholdkit/gateway";
import { createPool, createTenantStorage, instanceGate } from "@thresholdkit/postgres";
import { MS_PER_SECOND, toSafeListener } from "@thresholdkit/utilities";
import { Kysely, PostgresDialect } from "kysely";

import type { Secrets } from "../config/createSecrets";
import type { Config } from "../config/readConfig";

import { settingNames } from "../config/settingNames";
import { createPing } from "./createPing";

const CONNECTION_TIMEOUT_SECONDS = 5;
const IDLE_TIMEOUT_SECONDS = 10;
// Connections are replaced in time, so that one does not outlive a changed password or a moved server for long.
const MAX_LIFETIME_SECONDS = 1800;

export type Threshold = Door & {
  // Ends every connection, after the work that holds one. Calling it again does nothing more.
  close: () => Promise<void>;
  // Resolves when the database answers a query. It has a connection of its own, so it does not wait for the pool that
  // serves requests.
  ping: () => Promise<void>;
  // What an app serves and describes: the composition that the instance was made of.
  composition: Pick<Composition<unknown, string>, "access" | "modules" | "routes"> & {
    structure: Pick<Structure<unknown, string>, "defaultScope" | "scopeKinds">;
  };
};

// One instance of Threshold. It opens no connection until a call needs one.
export const createThreshold = <TenantRef, Kind extends string>({
  composition,
  config: {
    database: { connection },
    poolSize
  },
  onPoolError,
  secrets
}: {
  composition: Pick<Composition<TenantRef, Kind>, "access" | "modules" | "routes" | "structure" | "tenancy">;
  config: Pick<Config, "database" | "poolSize">;
  // Told about an error on an idle connection, for example when the database server restarts.
  onPoolError: (error: Error) => void;
  secrets: Secrets<typeof settingNames.databasePassword>;
}): Threshold => {
  const password = () => secrets.get(settingNames.databasePassword);
  const pool = createPool({
    connection,
    limits: {
      connectionTimeoutMillis: CONNECTION_TIMEOUT_SECONDS * MS_PER_SECOND,
      idleTimeoutMillis: IDLE_TIMEOUT_SECONDS * MS_PER_SECOND,
      max: poolSize,
      maxLifetimeSeconds: MAX_LIFETIME_SECONDS
    },
    password
  });
  pool.on("error", toSafeListener(onPoolError));

  const { engine, issue } = defineEngine({
    instanceGate,
    storage: createTenantStorage({ binding: composition.tenancy.binding, pool, schema: ENGINE_SCHEMA })
  });
  const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });
  const door = defineDoor({ composition, db, engine, issue });
  const probe = createPing({ connection, onPoolError, password });
  let closed: Promise<unknown> | null = null;

  return {
    ...door,
    close: async () => {
      await (closed ??= Promise.all([pool.end(), probe.close()]));
    },
    composition,
    ping: probe.ping
  };
};
