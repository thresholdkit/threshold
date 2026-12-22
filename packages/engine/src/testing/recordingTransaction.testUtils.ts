import { Kysely, type PostgresPool, type PostgresPoolClient, type PostgresQueryResult, PostgresDialect } from "kysely";

import type { EngineDB } from "../database/engineDb";
import type { TenantTransaction } from "../runtime/storagePort";

const ENGINE_SCHEMA = "engine";
const BEGIN_STATEMENT = "begin";
const NO_ROWS: readonly object[] = [];

type RecordedQuery = { parameters: readonly unknown[]; sql: string };

// A transaction over a scripted pool, so compiled SQL can be read without a server or the pg package.
export const createRecordingTransaction = async ({
  respond = () => NO_ROWS
}: { respond?: (sql: string) => readonly object[] } = {}) => {
  const queries: RecordedQuery[] = [];
  const client = {
    query: async (sql: string, parameters: readonly unknown[]) => {
      if (sql !== BEGIN_STATEMENT) {
        queries.push({ parameters, sql });
      }

      const rows = [...respond(sql)];

      return { command: "SELECT", rowCount: rows.length, rows } satisfies PostgresQueryResult<object>;
    },
    release: () => undefined
  } as PostgresPoolClient;
  const pool: PostgresPool = { connect: async () => client, end: async () => undefined, options: {} };
  const db = new Kysely<EngineDB>({ dialect: new PostgresDialect({ pool }) }).withSchema(ENGINE_SCHEMA);
  const transaction = await db.startTransaction().execute();
  const tx: TenantTransaction<EngineDB> = {
    deleteFrom: transaction.deleteFrom.bind(transaction),
    fn: transaction.fn,
    insertInto: transaction.insertInto.bind(transaction),
    selectFrom: transaction.selectFrom.bind(transaction),
    selectNoFrom: transaction.selectNoFrom.bind(transaction),
    setConstraints: async () => undefined,
    tryCatalogLock: async () => true,
    updateTable: transaction.updateTable.bind(transaction)
  };

  return { queries, tx };
};
