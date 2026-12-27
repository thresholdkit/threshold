import {
  type Environment,
  type Origin,
  connectionSettings,
  readSettingsFile,
  settingNames
} from "@thresholdkit/settings";
import { nook } from "@thresholdkit/utilities";
import { basename } from "node:path";

import type { SetupComposition } from "./setupInstance";
import type { SetupPrompts } from "./setupPrompts";

import { setupByAsking } from "./setupByAsking";
import { settingsOf, setupFromSettings } from "./setupFromSettings";

// Any of them says where the database is.
const placeSettings = [
  settingNames.databaseUrl,
  settingNames.databaseMaintenanceUrl,
  settingNames.databaseHost
] as const;

// Asks for everything on a terminal when nothing says where the database is. Otherwise it works on settings, and a
// variable of the environment wins over the same setting of the file.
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
  const sources = [env, file];
  const sourceNames = ["the environment", basename(settingsFile)];
  const isAddressed = placeSettings.some((name) => sources.some((source) => source[name]));

  if (isTerminal && !isAddressed) {
    // What is asked makes the whole connection, so a setting beside it would later be merged over what was written.
    const problems = connectionSettings.flatMap((setting) => {
      const source = sources.findIndex((values) => values[setting]);

      return source === -1
        ? []
        : [
            {
              message: `is already set in ${sourceNames[source]}, and the setup would ask for the whole connection. Remove it, or set ${settingNames.databaseUrl} or ${settingNames.databaseHost}. Nothing was changed.`,
              setting
            }
          ];
    });

    return problems.length > 0
      ? nook({ problems })
      : setupByAsking({ composition, keyFile, prompts, report, settingsFile });
  }

  // A variable left over from another project would go unnoticed. One that the file holds too is the file's.
  const isUnnoticed = ({ setting, source }: Origin) => sources[source] === env && env[setting] !== file[setting];

  return setupFromSettings({
    composition,
    confirm: async ({ origins, target }) => {
      const settings = settingsOf(origins.filter(isUnnoticed));

      return !isTerminal || settings.length === 0 || prompts.confirmAddress({ ...target, settings });
    },
    keyFile,
    report,
    sourceNames,
    sources
  });
};
