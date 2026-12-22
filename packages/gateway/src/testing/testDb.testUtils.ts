import {
  type CompiledQuery,
  type DatabaseConnection,
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type QueryResult
} from "kysely";

type RecordedQuery = Pick<CompiledQuery, "parameters" | "sql">;

// Records the compiled SQL and answers every query with one scripted result, without a server.
export const createTestDb = (result: QueryResult<object> = { rows: [] }) => {
  const queries: RecordedQuery[] = [];
  const connection = {
    executeQuery: async <Row>({ parameters, sql }: CompiledQuery) => {
      queries.push({ parameters, sql });

      return result as QueryResult<Row>;
    },
    streamQuery: () => {
      throw new Error("The test database does not stream.");
    }
  } satisfies DatabaseConnection;
  const driver = Object.assign(new DummyDriver(), { acquireConnection: async () => connection });
  const db = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler()
    }
  });

  return { db, queries };
};
