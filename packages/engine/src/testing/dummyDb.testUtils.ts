import {
  DummyDriver,
  Kysely,
  type KyselyConfig,
  type KyselyPlugin,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type RootOperationNode
} from "kysely";

export const createDummyDb = ({ log, plugins = [] }: Pick<KyselyConfig, "log" | "plugins"> = {}) =>
  new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler()
    },
    log,
    plugins
  });

const createNodeRecorder = () => {
  const nodes: RootOperationNode[] = [];
  const plugin = {
    transformQuery: ({ node }) => {
      nodes.push(node);

      return node;
    },
    transformResult: async ({ result }) => result
  } satisfies KyselyPlugin;

  return { nodes, plugin };
};

type RecordedQuery = { parameters: readonly unknown[]; sql: string };

export const createRecordingDb = () => {
  const { nodes, plugin } = createNodeRecorder();
  const queries: RecordedQuery[] = [];
  const db = createDummyDb({
    log: ({ level, query }) => {
      if (level === "query") {
        queries.push({ parameters: query.parameters, sql: query.sql });
      }
    },
    plugins: [plugin]
  });

  return { db, nodes, queries };
};
