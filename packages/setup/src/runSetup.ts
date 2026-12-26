import { type Environment, readSettingsFile, settingNames } from "@thresholdkit/server";

import type { SetupComposition } from "./setupInstance";
import type { SetupPrompts } from "./setupPrompts";

import { setupByAsking } from "./setupByAsking";
import { setupFromSettings } from "./setupFromSettings";

// Asks only on a terminal: for everything when nothing says where the database is, and for a yes when the environment
// says it. A variable of the environment wins over
// the same setting of the file, as with `node --env-file`.
export const runSetup = async ({
  composition,
  env,
  isTerminal,
  keyFile,
  prompts,
  report,
  settingsFile
}: {
  composition: SetupComposition;
  env: Environment;
  isTerminal: boolean;
  keyFile: string;
  prompts: SetupPrompts;
  report: (line: string) => void;
  settingsFile: string;
}) => {
  const file = await readSettingsFile(settingsFile);
  const settings = { ...file, ...env };
  const isKnown = Boolean(settings[settingNames.databaseUrl] || settings[settingNames.databaseMaintenanceUrl]);

  if (!isTerminal) {
    return setupFromSettings({ composition, env: settings, keyFile, report });
  }

  if (isKnown) {
    // The addresses that are not the file's: a variable left over from another project would go unnoticed.
    const fromEnvironment = [settingNames.databaseUrl, settingNames.databaseMaintenanceUrl].filter(
      (name) => env[name] && env[name] !== file[name]
    );

    return setupFromSettings({
      composition,
      confirm:
        fromEnvironment.length === 0
          ? undefined
          : async (target) => prompts.confirmAddress({ ...target, settings: fromEnvironment }),
      env: settings,
      keyFile,
      report
    });
  }

  return setupByAsking({ composition, keyFile, prompts, report, settingsFile });
};
