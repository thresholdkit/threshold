import type { PoolConnection } from "@thresholdkit/postgres";
import type { z } from "zod";

import { type FailureOutput, type SuccessOutput, nook, ok, unique, type ReadonlyList } from "@thresholdkit/utilities";

import type { SecretLocation } from "./defineSecretLocation";

import { maintenanceSchema, serverSchema } from "./connectionSettings";
import { namesSslMode } from "./databaseUrl";
import {
  DEFAULT_API_DOCS,
  DEFAULT_AUTO_MIGRATE,
  DEFAULT_POOL_SIZE,
  DEFAULT_PORT,
  instanceSchemas
} from "./instanceSettings";
import { connectionProblems, type InvalidValue, mergeConnections } from "./mergeConnections";
import { readSeedKeyLocation } from "./seedKeyHash";
import { type SettingName, settingNames } from "./settingNames";
import { withSource } from "./withSource";

// The setting that gave a value, and the place of its source among the sources.
export type Origin = { setting: SettingName; source: number };

// Where every value of a connection and its password came from.
export type ConnectionOrigins = {
  database: ReadonlyList<Origin>;
  maintenance: ReadonlyList<Origin>;
  // Those of the database names alone, and of the passwords.
  names: { database: Origin; maintenance: Origin };
  passwords: { database: Origin; maintenance: Origin };
};

export type DatabaseConfig = { connection: PoolConnection; password: SecretLocation };

export type Config = {
  // Whether the API document and what shows it are served.
  apiDocs: boolean;
  // Whether a start migrates the database, or only checks it.
  autoMigrate: boolean;
  database: DatabaseConfig;
  // The settings that gave the server's connection, for a problem with it.
  databaseSettings: ReadonlyList<SettingName>;
  maintenance: DatabaseConfig;
  // The settings that gave the maintenance connection, for a problem with it.
  maintenanceSettings: ReadonlyList<SettingName>;
  poolSize: number;
  port: number;
  // Where a start writes the key that it makes for the first owner.
  rootKeyPath?: string;
  // Where the hash of the key is that the first owner is made from.
  seedKeyHash?: SecretLocation;
};

export type ConfigProblem = { message: string; setting: string };

export type ConfigResult =
  | SuccessOutput<{ config: Config; origins: ConnectionOrigins }>
  | FailureOutput<{ problems: ReadonlyList<ConfigProblem> }>;

export type Environment = Readonly<Record<string, string | undefined>>;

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
  const rest = readValues({ schemas: instanceSchemas, source });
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
    sourceNames?: ReadonlyList<string>;
  } = {}
): ConfigResult => {
  const read = sources.map(readSource);
  const restOf = <Name extends keyof typeof instanceSchemas>({ name, until }: { name: Name; until?: number }) =>
    read.slice(0, until).find(({ rest }) => rest.values[name] !== undefined)?.rest.values[name];
  const seed = readSeedKeyLocation(sources, { sourceNames });
  const problems = [
    ...connectionProblems(read),
    ...read.flatMap(({ rest }, source) =>
      rest.invalid.flatMap((problem) =>
        restOf({ name: problem.setting as keyof typeof instanceSchemas, until: source }) === undefined
          ? [{ ...problem, source }]
          : []
      )
    )
  ];

  if (problems.length > 0 || !seed.ok) {
    return nook({
      problems: [
        ...problems.map(({ message, setting, source }) => ({
          message: withSource({ sourceName: sourceNames[source], text: message }),
          setting
        })),
        ...(seed.ok ? [] : seed.problems)
      ]
    });
  }

  const merged = mergeConnections(read);

  if (!merged.ok) {
    return merged;
  }

  const { database, maintenance } = merged;

  return ok({
    config: {
      apiDocs: restOf({ name: settingNames.apiDocs }) ?? DEFAULT_API_DOCS,
      autoMigrate: restOf({ name: settingNames.autoMigrate }) ?? DEFAULT_AUTO_MIGRATE,
      database: database.config,
      databaseSettings: unique(database.origins.map(({ setting }) => setting)),
      maintenance: maintenance.config,
      maintenanceSettings: unique(maintenance.origins.map(({ setting }) => setting)),
      poolSize: restOf({ name: settingNames.databasePoolSize }) ?? DEFAULT_POOL_SIZE,
      port: restOf({ name: settingNames.port }) ?? DEFAULT_PORT,
      rootKeyPath: restOf({ name: settingNames.rootKeyPath }),
      seedKeyHash: seed.location
    },
    origins: {
      database: database.origins,
      maintenance: maintenance.origins,
      names: { database: database.nameOrigin, maintenance: maintenance.nameOrigin },
      passwords: { database: database.passwordOrigin, maintenance: maintenance.passwordOrigin }
    }
  });
};
