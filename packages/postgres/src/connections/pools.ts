import type { Kysely, PostgresPool } from "kysely";

import { Pool, type PoolConfig } from "pg";

import { typeParsers } from "./typeParsers";

export type PoolConnection = {
  database: string;
  host: string;
  port: number;
  ssl: PoolConfig["ssl"];
  user: string;
};

// pg calls it for every new connection, so a rotated credential applies without restarting the pool.
export type PoolPassword = () => Promise<string>;

export type PoolLimits = {
  connectionTimeoutMillis: number;
  idleTimeoutMillis: number;
  max: number;
  maxLifetimeSeconds: number;
};

export type RuntimePool = PostgresPool;

// For work that spans tenants or tracks: migration, preflight, reconcile and owner bootstrap.
export type MaintenanceDb = Kysely<unknown>;

// Never pass connectionString: pg merges a parsed connection string over the config and drops a password function.
// Only the named fields reach pg, so an extra field on a caller's object cannot slip in.
// Callers must attach an "error" listener to the pool: pg emits idle-client errors there and Node throws without one.
export const createPool = ({
  connection: { database, host, port, ssl, user },
  limits: { connectionTimeoutMillis, idleTimeoutMillis, max, maxLifetimeSeconds },
  password
}: {
  connection: PoolConnection;
  limits: PoolLimits;
  password: PoolPassword;
}) => {
  const pool = new Pool({
    connectionTimeoutMillis,
    database,
    host,
    idleTimeoutMillis,
    max,
    maxLifetimeSeconds,
    password,
    port,
    ssl,
    types: typeParsers,
    user
  });

  // pg removes its idle listener while a client is checked out, so an error on that client (for example the server
  // ending the session mid-transaction) would throw and stop Node. This listener swallows it: the next query on the
  // client rejects, and pg-pool drops the client on release because it is no longer queryable.
  pool.on("connect", (client) => {
    client.on("error", () => undefined);
  });

  return pool;
};
