import {
  createSecrets,
  type Environment,
  type Origin,
  readConfig,
  withSource,
  settingNames,
  errorCode
} from "@thresholdkit/settings";
import { nook, ok, unique } from "@thresholdkit/utilities";

import type { AddressTarget } from "./setupPrompts";

import { createDb } from "./connection";
import { describeCause, describeProblem } from "./describeProblem";
import { describeTarget } from "./describeTarget";
import { type SetupComposition, setupInstance } from "./setupInstance";
import { setupRefusals } from "./setupProblems";

// The settings that gave the values, each once.
export const settingsOf = (origins: readonly Origin[]) => unique(origins.map(({ setting }) => setting));

// The setup with everything said by settings, which asks nothing: migrates with the maintenance login, gives the
// server's login its rights and creates the first owner.
export const setupFromSettings = async ({
  composition,
  confirm,
  keyFile,
  report,
  sourceNames = [],
  sources
}: {
  composition: SetupComposition;
  // Asked before anything is opened or changed.
  confirm?: (plan: { origins: readonly Origin[]; target: Omit<AddressTarget, "settings"> }) => Promise<boolean>;
  keyFile: string;
  report: (line: string) => void;
  // What a problem of a value calls its source.
  sourceNames?: readonly string[];
  // The strongest first.
  sources: readonly Environment[];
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
  // The setup migrates one database, and a server connects to its own. Behind another host or port there may be a
  // connection pooler, which names its databases as it likes.
  const isElsewhere =
    database.connection.host !== maintenance.connection.host ||
    database.connection.port !== maintenance.connection.port;

  if (!isElsewhere && database.connection.database !== maintenance.connection.database) {
    return nook({
      problems: [
        describeProblem({
          problem: {
            code: setupRefusals.twoDatabases,
            maintenance: maintenance.connection.database,
            server: database.connection.database
          },
          source: namedSettings([origins.names.database, origins.names.maintenance])
        })
      ]
    });
  }

  const serverLogin = database.connection.user === maintenance.connection.user ? undefined : database.connection.user;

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

  report(`Setting up ${describeTarget(target).join("; ")}.`);

  const agreed = await confirm?.({
    origins: [...origins.database, ...origins.maintenance],
    target: { ...target, serverLogin }
  });

  if (agreed === false) {
    report("Nothing was changed.");

    return ok();
  }

  const read = await createSecrets({
    locations: { [settingNames.databaseMaintenancePassword]: maintenance.password },
    onReadError: ({ error }) => report(`${passwordSetting}: ${error.message}`)
  });

  if (!read.ok) {
    return nook({ problems: read.missing.map(({ error }) => ({ message: error.message, setting: passwordSetting })) });
  }

  // Where the connection comes from, for a problem with it.
  const source = namedSettings(origins.maintenance);
  const db = createDb({
    connection: maintenance.connection,
    password: () => read.secrets.get(settingNames.databaseMaintenancePassword)
  });

  try {
    const result = await setupInstance({ composition, db, keyFile, report, serverLogin });

    return result.ok
      ? ok()
      : nook({
          problems: [
            describeProblem({ problem: result.problem, serverSource: namedSettings(origins.database), source })
          ]
        });
  } catch (error) {
    if (errorCode(error) === undefined) {
      throw error;
    }

    return nook({ problems: [{ message: `the setup failed: ${describeCause(error)}`, setting: source }] });
  } finally {
    await db.destroy();
  }
};
