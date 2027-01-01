import type { PoolConnection } from "@thresholdkit/postgres";

type Place = Pick<PoolConnection, "database" | "host" | "port">;

// How the database of the maintenance connection relates to the one of the server's. Behind another host or port there
// may be a connection pooler, which names its databases as it likes, so only at one address do two names mean two
// databases: one would be migrated, and the server would serve the other.
export const compareDatabases = ({ database, maintenance }: { database: Place; maintenance: Place }) => {
  const isElsewhere = database.host !== maintenance.host || database.port !== maintenance.port;

  return { isElsewhere, isTwoDatabases: !isElsewhere && database.database !== maintenance.database };
};
