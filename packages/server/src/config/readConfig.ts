import type { PoolConnection } from "@thresholdkit/postgres";

import { MAX_ACTIVE_APPLIES } from "@thresholdkit/engine";
import { type FailureOutput, type SuccessOutput, type UnionOf, nook, ok } from "@thresholdkit/utilities";
import { z } from "zod";

import { databaseUrlSchema, decode } from "./databaseUrl";
import { settingNames } from "./settingNames";

export type SettingName = UnionOf<typeof settingNames>;

export const secretOrigins = { environment: "environment", file: "file" } as const;

// `setting` names where the secret came from, so that a later failure can say it.
export type SecretLocation =
  | { from: typeof secretOrigins.environment; setting: SettingName; value: string }
  | { from: typeof secretOrigins.file; path: string; setting: SettingName };

export type DatabaseConfig = { connection: PoolConnection; password: SecretLocation };

export type ThresholdConfig = {
  database: DatabaseConfig;
  maintenance: DatabaseConfig;
  poolSize: number;
  port: number;
};

export type ConfigProblem = { message: string; setting: string };

export type ConfigResult =
  | SuccessOutput<{ config: ThresholdConfig }>
  | FailureOutput<{ problems: readonly ConfigProblem[] }>;

export type Environment = Readonly<Record<string, string | undefined>>;

// An apply holds one connection for its transaction and takes a second one to check the caller again.
const CONNECTIONS_PER_APPLY = 2;
const CONNECTIONS_FOR_REQUESTS = 1;
// Fewer would let the applies take every connection, and no other request would get an answer.
const MIN_POOL_SIZE = MAX_ACTIVE_APPLIES * CONNECTIONS_PER_APPLY + CONNECTIONS_FOR_REQUESTS;
// Leaves a few connections for requests while every apply slot is taken.
const DEFAULT_POOL_SIZE = 10;
const DEFAULT_PORT = 3000;
const MAX_PORT = 65_535;

type ConnectionSettings = { file: SettingName; password: SettingName; url: SettingName };

const runtimeSettings = {
  file: settingNames.databasePasswordFile,
  password: settingNames.databasePassword,
  url: settingNames.databaseUrl
} as const satisfies ConnectionSettings;

const maintenanceSettings = {
  file: settingNames.databaseMaintenancePasswordFile,
  password: settingNames.databaseMaintenancePassword,
  url: settingNames.databaseMaintenanceUrl
} as const satisfies ConnectionSettings;

// A connection takes its password from exactly one place, and each place is one flavour.
const passwordSchema = ({ file, password, url }: ConnectionSettings) =>
  z.union(
    [
      z.strictObject({ inUrl: z.string() }).transform(({ inUrl }): SecretLocation => ({
        from: secretOrigins.environment,
        setting: url,
        // A badly encoded one is reported by the URL.
        value: decode(inUrl) ?? inUrl
      })),
      z.strictObject({ inSetting: z.string() }).transform(({ inSetting }): SecretLocation => ({
        from: secretOrigins.environment,
        setting: password,
        value: inSetting
      })),
      z
        .strictObject({ inFile: z.string() })
        .transform(({ inFile }): SecretLocation => ({ from: secretOrigins.file, path: inFile, setting: file }))
    ],
    { error: `set the password in exactly one of ${url}, ${password}, ${file}` }
  );

const connectionSchema = (settings: ConnectionSettings) =>
  z
    .object({ password: passwordSchema(settings), url: databaseUrlSchema })
    .transform(({ password, url }): DatabaseConfig => ({ connection: url, password }));

const wholeNumber = ({ max = Number.MAX_SAFE_INTEGER, message, min }: { max?: number; message: string; min: number }) =>
  z.coerce.number({ error: message }).int(message).min(min, message).max(max, message);

const withoutEmpty = (env: Environment): Environment =>
  Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined && value !== ""));

// The settings of one connection, with only the password places that are set.
const toConnection = ({
  env,
  settings: { file, password, url }
}: {
  env: Environment;
  settings: ConnectionSettings;
}) => ({
  password: withoutEmpty({
    inFile: env[file],
    inSetting: env[password],
    inUrl: URL.parse(env[url] ?? "")?.password
  }),
  url: env[url]
});

// Compose files and shells often pass a variable that was never set as an empty string, so it counts as not set.
const toSettings = (input: Environment) => {
  const env = withoutEmpty(input);
  const hasMaintenance = Object.values(maintenanceSettings).some((name) => name in env);

  return {
    database: toConnection({ env, settings: runtimeSettings }),
    maintenance: hasMaintenance ? toConnection({ env, settings: maintenanceSettings }) : undefined,
    [settingNames.databasePoolSize]: env[settingNames.databasePoolSize],
    [settingNames.port]: env[settingNames.port]
  };
};

const settingsSchema = z.object({
  database: connectionSchema(runtimeSettings),
  // Its own connection, or none of its settings, which means the runtime one.
  maintenance: connectionSchema(maintenanceSettings).optional(),
  [settingNames.databasePoolSize]: wholeNumber({
    message: `must be a whole number of at least ${MIN_POOL_SIZE}`,
    min: MIN_POOL_SIZE
  }).default(DEFAULT_POOL_SIZE),
  [settingNames.port]: wholeNumber({ max: MAX_PORT, message: `must be a port from 1 to ${MAX_PORT}`, min: 1 }).default(
    DEFAULT_PORT
  )
});

// A problem of a connection is reported under its URL.
const urlSettings = new Map<PropertyKey, SettingName>([
  ["database", runtimeSettings.url],
  ["maintenance", maintenanceSettings.url]
]);

const toProblem = ({ message, path: [first = ""] }: z.core.$ZodIssue): ConfigProblem => ({
  message,
  setting: urlSettings.get(first) ?? String(first)
});

// Takes a plain record and reads nothing else, so the caller decides where the settings come from.
export const readConfig = (env: Environment): ConfigResult => {
  const settings = settingsSchema.safeParse(toSettings(env));

  if (!settings.success) {
    return nook({ problems: settings.error.issues.map(toProblem) });
  }

  const { database, maintenance = database } = settings.data;

  return ok({
    config: {
      database,
      maintenance,
      poolSize: settings.data[settingNames.databasePoolSize],
      port: settings.data[settingNames.port]
    }
  });
};
