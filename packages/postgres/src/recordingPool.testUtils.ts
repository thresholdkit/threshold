import type { Nullable } from "@thresholdkit/shared-utilities/types";
import type { PostgresPool, PostgresPoolClient, PostgresQueryResult } from "kysely";

type RecordedQuery = { parameters: readonly unknown[]; sql: string };

type RecordingPoolOptions = {
  failOn?: Nullable<RegExp>;
  respond?: (sql: string) => readonly object[];
};

const NO_ROWS: readonly object[] = [];

// Records every statement a pooled client runs, including transaction control, in order.
export const createRecordingPool = ({ failOn = null, respond = () => NO_ROWS }: RecordingPoolOptions = {}) => {
  const queries: RecordedQuery[] = [];
  const client = {
    query: async (sql: string, parameters: readonly unknown[]) => {
      queries.push({ parameters, sql });

      if (failOn?.test(sql)) {
        throw new Error(`Recording pool failed on: ${sql}`);
      }

      const rows = [...respond(sql)];

      return { command: "SELECT", rowCount: rows.length, rows } satisfies PostgresQueryResult<object>;
    },
    release: () => undefined
  } as PostgresPoolClient;
  const pool: PostgresPool = {
    connect: async () => client,
    end: async () => undefined,
    options: {}
  };

  return { pool, queries };
};
