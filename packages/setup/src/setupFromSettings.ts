import { createSecrets, type Environment, readConfig, settingNames, errorCode } from "@thresholdkit/server";
import { nook, ok } from "@thresholdkit/utilities";

import type { AddressTarget } from "./setupPrompts";

import { createDb } from "./connection";
import { describeCause, describeProblem } from "./describeProblem";
import { type SetupComposition, setupInstance } from "./setupInstance";

// The setup with everything said by settings, which asks nothing: migrates with the maintenance login, gives the
// server's login its rights and creates the first owner.
export const setupFromSettings = async ({
  composition,
  confirm,
  env,
  keyFile,
  report
}: {
  composition: SetupComposition;
  // Asked before anything is opened or changed.
  confirm?: (target: Omit<AddressTarget, "settings">) => Promise<boolean>;
  env: Environment;
  keyFile: string;
  report: (line: string) => void;
}) => {
  const settings = readConfig(env);

  if (!settings.ok) {
    return nook({ problems: settings.problems });
  }

  const { database, maintenance } = settings.config;
  const serverLogin = database.connection.user === maintenance.connection.user ? undefined : database.connection.user;

  if (confirm) {
    const { database: name, host, port, user: login } = maintenance.connection;

    if (!(await confirm({ database: name, host, login, port, serverLogin }))) {
      report("Nothing was changed.");

      return ok();
    }
  }

  const read = await createSecrets({
    locations: { [settingNames.databaseMaintenancePassword]: maintenance.password },
    onReadError: ({ error, setting }) => report(`${setting}: ${error.message}`)
  });

  if (!read.ok) {
    return nook({ problems: read.missing.map(({ error, setting }) => ({ message: error.message, setting })) });
  }

  // Without a maintenance URL, the connection is the one of the server.
  const urlSetting = env[settingNames.databaseMaintenanceUrl]
    ? settingNames.databaseMaintenanceUrl
    : settingNames.databaseUrl;
  const db = createDb({
    connection: maintenance.connection,
    password: () => read.secrets.get(settingNames.databaseMaintenancePassword)
  });

  try {
    const result = await setupInstance({ composition, db, keyFile, report, serverLogin });

    return result.ok ? ok() : nook({ problems: [describeProblem({ problem: result.problem, source: urlSetting })] });
  } catch (error) {
    if (errorCode(error) === undefined) {
      throw error;
    }

    return nook({ problems: [{ message: `the setup failed: ${describeCause(error)}`, setting: urlSetting }] });
  } finally {
    await db.destroy();
  }
};
