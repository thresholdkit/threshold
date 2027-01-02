import { unique, type ReadonlyList } from "@thresholdkit/utilities";
import { z } from "zod";

import type { Config } from "./readConfig";

import { maintenanceSchema, serverSchema } from "./connectionSettings";
import {
  DEFAULT_API_DOCS,
  DEFAULT_AUTO_MIGRATE,
  DEFAULT_POOL_SIZE,
  DEFAULT_PORT,
  instanceSchemas
} from "./instanceSettings";
import { connectionProblems, mergeConnections } from "./mergeConnections";
import { printProblems } from "./printProblems";
import { oneSeedKey, seedKeySchema } from "./seedKeyHash";
import { settingNames } from "./settingNames";

// What a server is started with, of the variables of its environment.
export type ServerConfig = Pick<
  Config,
  | "apiDocs"
  | "autoMigrate"
  | "database"
  | "databaseSettings"
  | "maintenance"
  | "maintenanceSettings"
  | "poolSize"
  | "port"
  | "rootKeyPath"
  | "seedKeyHash"
>;

const server = {
  ...serverSchema.shape,
  ...maintenanceSchema.shape,
  [settingNames.apiDocs]: instanceSchemas[settingNames.apiDocs].optional(),
  [settingNames.autoMigrate]: instanceSchemas[settingNames.autoMigrate].optional(),
  [settingNames.databasePoolSize]: instanceSchemas[settingNames.databasePoolSize].optional(),
  [settingNames.port]: instanceSchemas[settingNames.port].optional(),
  [settingNames.rootKeyPath]: instanceSchemas[settingNames.rootKeyPath].optional(),
  ...seedKeySchema.shape
};

// What concerns several variables, once each of them is right.
const toServerConfig = (
  {
    [settingNames.apiDocs]: apiDocs = DEFAULT_API_DOCS,
    [settingNames.autoMigrate]: autoMigrate = DEFAULT_AUTO_MIGRATE,
    [settingNames.databasePoolSize]: poolSize = DEFAULT_POOL_SIZE,
    [settingNames.port]: port = DEFAULT_PORT,
    [settingNames.rootKeyPath]: rootKeyPath,
    [settingNames.seedKeyHash]: hashGiven,
    [settingNames.seedKeyHashFile]: hashFile,
    ...connections
  }: z.output<z.ZodObject<typeof server>>,
  context: z.RefinementCtx
): ServerConfig => {
  // The variables of one environment say the connection between them.
  const given = Object.entries(connections);
  const givenOf = (shape: object) => Object.fromEntries(given.filter(([setting]) => setting in shape));
  const source = { invalid: [], maintenance: givenOf(maintenanceSchema.shape), server: givenOf(serverSchema.shape) };
  const conflicts = connectionProblems([source]);
  const merged = conflicts.length === 0 ? mergeConnections([source]) : undefined;

  if (hashGiven && hashFile) {
    context.addIssue({ code: "custom", message: oneSeedKey.message, path: [oneSeedKey.setting] });

    return z.NEVER;
  }

  if (!merged?.ok) {
    for (const { message, setting } of merged?.problems ?? conflicts) {
      context.addIssue({ code: "custom", message, path: [setting] });
    }

    return z.NEVER;
  }

  return {
    apiDocs,
    autoMigrate,
    database: merged.database.config,
    databaseSettings: unique(merged.database.origins.map(({ setting }) => setting)),
    maintenance: merged.maintenance.config,
    maintenanceSettings: unique(merged.maintenance.origins.map(({ setting }) => setting)),
    poolSize,
    port,
    rootKeyPath,
    seedKeyHash: hashGiven ?? hashFile
  };
};

// The options of `createEnv` of `@t3-oss/env-core` that every server shares.
export const serverEnv = {
  createFinalSchema: (shape: typeof server) => z.object(shape).transform(toServerConfig),
  emptyStringAsUndefined: true,
  onValidationError: (
    issues: readonly { message: string; path?: ReadonlyList<PropertyKey | { key: PropertyKey }> }[]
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
