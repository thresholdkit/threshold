import type { PostgresPool, PostgresPoolClient } from "kysely";

// A pool whose every statement answers no rows, for code that needs a pool but is judged by something else.
export const createIdlePool = (): PostgresPool => {
  const client = {
    query: async () => ({ command: "SELECT", rowCount: 0, rows: [] }),
    release: () => undefined
  } as unknown as PostgresPoolClient;

  return { connect: async () => client, end: async () => undefined, options: {} };
};
