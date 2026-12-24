import {
  DummyDriver,
  Kysely,
  type KyselyPlugin,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type RootOperationNode
} from "kysely";

// A database that runs nothing and keeps the nodes of what would have run.
export const createNodeRecordingDb = () => {
  const nodes: RootOperationNode[] = [];
  const recorder = {
    transformQuery: ({ node }) => {
      nodes.push(node);

      return node;
    },
    transformResult: async ({ result }) => result
  } satisfies KyselyPlugin;
  const db = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler()
    },
    plugins: [recorder]
  });

  return { db, nodes };
};
