// The way from the settings of a command to a connection of the login that owns the tables.
import type { PoolConnection } from "@thresholdkit/postgres";

import { createDb } from "@thresholdkit/boot";
import {
  compareDatabases,
  type Environment,
  type Origin,
  readConfig,
  readSecrets,
  type SecretLocation,
  settingNames,
  withSource
} from "@thresholdkit/settings";
import { nook, ok, unique, type ReadonlyList } from "@thresholdkit/utilities";

import { describeProblem } from "./describeProblem";
import { type SetupAction, setupRefusals } from "./setupProblems";

// Reads both connections, and refuses two that name two databases at one host and port. Connects to nothing.
export const readConnection = ({
  action,
  sourceNames,
  sources
}: {
  action: SetupAction;
  // What a problem of a value calls its source.
  sourceNames: ReadonlyList<string>;
  // The strongest first.
  sources: ReadonlyList<Environment>;
}) => {
  const settings = readConfig(sources, { sourceNames });

  if (!settings.ok) {
    return nook({ problems: settings.problems });
  }

  const {
    config: { database, maintenance },
    origins
  } = settings;
  const named = ({ setting, source }: Origin) => withSource({ sourceName: sourceNames[source], text: setting });
  const namedSettings = (given: readonly Origin[]) => unique(given.map(named)).join(", ");
  const passwordSetting = named(origins.passwords.maintenance);
  const { isElsewhere, isTwoDatabases } = compareDatabases({
    database: database.connection,
    maintenance: maintenance.connection
  });

  if (isTwoDatabases) {
    return nook({
      problems: [
        describeProblem({
          problem: {
            action,
            code: setupRefusals.twoDatabases,
            maintenance: maintenance.connection.database,
            server: database.connection.database
          },
          source: namedSettings([origins.names.database, origins.names.maintenance])
        })
      ]
    });
  }

  const { database: name, host, port, user: login } = maintenance.connection;
  const { database: serverName, host: serverHost, port: serverPort } = database.connection;
  const target = {
    database: name,
    host,
    login,
    passwordSetting,
    port,
    server: isElsewhere ? { database: serverName, host: serverHost, port: serverPort } : undefined
  };

  return ok({ database, maintenance, named, namedSettings, origins, passwordSetting, target });
};

// Reads the password of the maintenance login. The caller destroys `db`.
export const openMaintenance = async ({
  maintenance,
  passwordSetting,
  report
}: {
  maintenance: { connection: PoolConnection; password: SecretLocation };
  passwordSetting: string;
  report: (line: string) => void;
}) => {
  const read = await readSecrets({
    locations: { [settingNames.databaseMaintenancePassword]: maintenance.password },
    onReadError: ({ message }) => report(`${passwordSetting}: ${message}`)
  });

  if (!read.ok) {
    return nook({ problems: read.missing.map(({ message }) => ({ message, setting: passwordSetting })) });
  }

  return ok({
    db: createDb({
      connection: maintenance.connection,
      password: () => read.secrets.get(settingNames.databaseMaintenancePassword)
    })
  });
};
