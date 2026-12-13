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

// The pool the engine runs on; pg.Pool satisfies it.
export type RuntimePool = PostgresPool;

// For work that spans tenants or tracks: migration, preflight, reconcile and owner bootstrap.
export type MaintenanceDb = Kysely<unknown>;

// Never pass connectionString: pg merges a parsed connection string over the config and drops a password function.
export const createPool = ({
  connection,
  limits,
  password
}: {
  connection: PoolConnection;
  limits: PoolLimits;
  password: PoolPassword;
}) => new Pool({ ...connection, ...limits, password, types: typeParsers });
