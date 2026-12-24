import {
  type DatabaseConnection,
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type TransactionSettings
} from "kysely";

// A database for code that must not need one: every query fails with `failure`, and only how transactions end is
// recorded.
export const createTestDb = ({ failure = new Error("The test database answers no query.") } = {}) => {
  const transactions: string[] = [];
  const fail = () => {
    throw failure;
  };
  const connection = { executeQuery: async () => fail(), streamQuery: fail } satisfies DatabaseConnection;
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

  return { db, transactions };
};
