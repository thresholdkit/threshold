import {
  type CompiledQuery,
  type DatabaseConnection,
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type QueryResult,
  type TransactionSettings
} from "kysely";

type RecordedQuery = Pick<CompiledQuery, "parameters" | "sql">;

type Answer = QueryResult<object> | ((query: RecordedQuery) => QueryResult<object>);

// Records the compiled SQL and how transactions end, without a server. Every query gets the same scripted result, unless
// a function answers per query, or throws as the database would.
export const createTestDb = (answer: Answer = { rows: [] }) => {
  const queries: RecordedQuery[] = [];
  const transactions: string[] = [];
  const connection = {
    executeQuery: async <Row>({ parameters, sql }: CompiledQuery) => {
      queries.push({ parameters, sql });
      const result = typeof answer === "function" ? answer({ parameters, sql }) : answer;

      return result as QueryResult<Row>;
    },
    streamQuery: () => {
      throw new Error("The test database does not stream.");
    }
  } satisfies DatabaseConnection;
  const driver = Object.assign(new DummyDriver(), {
    acquireConnection: async () => connection,
    beginTransaction: async (_connection: DatabaseConnection, { isolationLevel }: TransactionSettings) => {
      transactions.push(`begin ${isolationLevel}`);
    },
    commitTransaction: async () => {
      transactions.push("commit");
    },
    rollbackTransaction: async () => {
      transactions.push("rollback");
    }
  });
  const db = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler()
    }
  });

  return { db, queries, transactions };
};
