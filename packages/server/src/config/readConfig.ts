import type { PoolConnection } from "@thresholdkit/postgres";

import { MAX_ACTIVE_APPLIES } from "@thresholdkit/engine";
import { type FailureOutput, type SuccessOutput, nook, ok } from "@thresholdkit/utilities";
import { z } from "zod";

import type { SecretLocation } from "./secretLocation";

import { maintenanceSchema, serverSchema } from "./connectionSettings";
import { namesSslMode } from "./databaseUrl";
import { connectionProblems, type InvalidValue, mergeConnections } from "./mergeConnections";
import { type SettingName, settingNames } from "./settingNames";
import { portSchema, wholeNumber } from "./wholeNumber";

// The setting that gave a value, and the place of its source among the sources.
export type Origin = { setting: SettingName; source: number };

// Where every value of a connection and its password came from.
export type ConnectionOrigins = {
  database: readonly Origin[];
  maintenance: readonly Origin[];
  // Those of the passwords alone.
  passwords: { database: Origin; maintenance: Origin };
};

// A text about a value, with the name of the source that gave it, when the source has one.
export const withSource = ({ sourceName, text }: { sourceName: string | undefined; text: string }) =>
  sourceName === undefined ? text : `${text} (from ${sourceName})`;

export type DatabaseConfig = { connection: PoolConnection; password: SecretLocation };

export type Config = {
  // Whether the API document and what shows it are served.
  apiDocs: boolean;
  database: DatabaseConfig;
  maintenance: DatabaseConfig;
  poolSize: number;
  port: number;
};

export type ConfigProblem = { message: string; setting: string };

export type ConfigResult =
  | SuccessOutput<{ config: Config; origins: ConnectionOrigins }>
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

const restSchemas = {
  [settingNames.apiDocs]: z.stringbool({ error: "must be true or false" }),
  [settingNames.databasePoolSize]: wholeNumber({
    message: `must be a whole number of at least ${MIN_POOL_SIZE}`,
    min: MIN_POOL_SIZE
  }),
  [settingNames.port]: portSchema
} as const;

// Compose files and shells often pass a variable that was never set as an empty string, so it counts as not set.
// Each setting is read on its own, so that a wrong one does not hide what the others say.
const readValues = <Schemas extends Record<string, z.ZodType>>({
  schemas,
  source
}: {
  schemas: Schemas;
  source: Environment;
}) => {
  const invalid: InvalidValue[] = [];
  const values: Record<string, unknown> = {};

  for (const [setting, schema] of Object.entries(schemas)) {
    const value = source[setting];

    if (value !== undefined && value !== "") {
      const read = schema.safeParse(value);

      if (read.success) {
        values[setting] = read.data;
      } else {
        invalid.push(
          ...read.error.issues.map(({ message }) => ({ message, namesSslMode: namesSslMode(value), setting }))
        );
      }
    }
  }

  return { invalid, values: values as { [Name in keyof Schemas]?: z.output<Schemas[Name]> } };
};

const readSource = (source: Environment) => {
  const maintenance = readValues({ schemas: maintenanceSchema.shape, source });
  const rest = readValues({ schemas: restSchemas, source });
  const server = readValues({ schemas: serverSchema.shape, source });

  return {
    invalid: [...maintenance.invalid, ...server.invalid],
    maintenance: maintenance.values,
    rest,
    server: server.values
  };
};

// Merges the sources value by value, the strongest first, such as the environment before a file; `mergeConnections` says
// how. Takes plain records and reads nothing else, so the caller decides where the settings come from.
export const readConfig = (
  sources: readonly Environment[],
  {
    sourceNames = []
  }: {
    // What the problem of a value calls its source, in the order of `sources`.
    sourceNames?: readonly string[];
  } = {}
): ConfigResult => {
  const read = sources.map(readSource);
  const restOf = <Name extends keyof typeof restSchemas>({ name, until }: { name: Name; until?: number }) =>
    read.slice(0, until).find(({ rest }) => rest.values[name] !== undefined)?.rest.values[name];
  const problems = [
    ...connectionProblems(read),
    ...read.flatMap(({ rest }, source) =>
      rest.invalid.flatMap((problem) =>
        restOf({ name: problem.setting as keyof typeof restSchemas, until: source }) === undefined
          ? [{ ...problem, source }]
          : []
      )
    )
  ];

  if (problems.length > 0) {
    return nook({
      problems: problems.map(({ message, setting, source }) => ({
        message: withSource({ sourceName: sourceNames[source], text: message }),
        setting
      }))
    });
  }

  const merged = mergeConnections(read);

  if (!merged.ok) {
    return merged;
  }

  const { database, maintenance } = merged;

  return ok({
    config: {
      apiDocs: restOf({ name: settingNames.apiDocs }) ?? true,
      database: database.config,
      maintenance: maintenance.config,
      poolSize: restOf({ name: settingNames.databasePoolSize }) ?? DEFAULT_POOL_SIZE,
      port: restOf({ name: settingNames.port }) ?? DEFAULT_PORT
    },
    origins: {
      database: database.origins,
      maintenance: maintenance.origins,
      passwords: { database: database.passwordOrigin, maintenance: maintenance.passwordOrigin }
    }
  });
};
