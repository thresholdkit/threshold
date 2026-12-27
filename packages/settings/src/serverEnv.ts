import { z } from "zod";

import type { Config } from "./readConfig";

import { serverSchema } from "./connectionSettings";
import { DEFAULT_API_DOCS, DEFAULT_POOL_SIZE, DEFAULT_PORT, instanceSchemas } from "./instanceSettings";
import { connectionProblems, mergeConnections } from "./mergeConnections";
import { printProblems } from "./printProblems";
import { settingNames } from "./settingNames";

// What a server is started with, of the variables of its environment.
export type ServerConfig = Pick<Config, "apiDocs" | "database" | "poolSize" | "port">;

const server = {
  ...serverSchema.shape,
  [settingNames.apiDocs]: instanceSchemas[settingNames.apiDocs].optional(),
  [settingNames.databasePoolSize]: instanceSchemas[settingNames.databasePoolSize].optional(),
  [settingNames.port]: instanceSchemas[settingNames.port].optional()
};

// What concerns several variables, once each of them is right.
const toServerConfig = (
  {
    [settingNames.apiDocs]: apiDocs = DEFAULT_API_DOCS,
    [settingNames.databasePoolSize]: poolSize = DEFAULT_POOL_SIZE,
    [settingNames.port]: port = DEFAULT_PORT,
    ...connection
  }: z.output<z.ZodObject<typeof server>>,
  context: z.RefinementCtx
): ServerConfig => {
  // The variables of one environment say the connection between them.
  const source = { invalid: [], maintenance: {}, server: connection };
  const conflicts = connectionProblems([source]);
  const merged = conflicts.length === 0 ? mergeConnections([source]) : undefined;

  if (!merged?.ok) {
    for (const { message, setting } of merged?.problems ?? conflicts) {
      context.addIssue({ code: "custom", message, path: [setting] });
    }

    return z.NEVER;
  }

  return { apiDocs, database: merged.database.config, poolSize, port };
};

// The options of `createEnv` of `@t3-oss/env-core` that every server shares.
export const serverEnv = {
  createFinalSchema: (shape: typeof server) => z.object(shape).transform(toServerConfig),
  emptyStringAsUndefined: true,
  onValidationError: (
    issues: readonly { message: string; path?: readonly (PropertyKey | { key: PropertyKey })[] }[]
  ): never => {
    printProblems({
      output: console,
      problems: issues.map(({ message, path = [] }) => {
        const [name] = path;

        return { message, setting: String(typeof name === "object" ? name.key : name) };
      })
    });
    process.exit(1);
  },
  server
};
