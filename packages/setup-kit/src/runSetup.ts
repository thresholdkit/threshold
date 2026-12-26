import {
  type Environment,
  type Origin,
  type SettingName,
  connectionSettings,
  readSettings,
  settingNames
} from "@thresholdkit/settings";
import { nook } from "@thresholdkit/utilities";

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

// Asks for everything on a terminal when there are no arguments and nothing says where the database is. Otherwise it
// works on settings.
export const runSetup = async ({
  composition,
  env,
  envFile,
  given = {},
  isTerminal,
  keyFile,
  prompts,
  report,
  settingsFile
}: {
  composition: SetupComposition;
  env: Environment;
  // The file that `--env-file` names.
  envFile?: string;
  // The values given as arguments.
  given?: Readonly<Partial<Record<SettingName, string>>>;
  isTerminal: boolean;
  keyFile: string;
  prompts: SetupPrompts;
  report: (line: string) => void;
  settingsFile: string;
}) => {
  const read = await readSettings({ defaultFile: settingsFile, env, envFile, given, names: connectionSettings });

  if (!read.ok) {
    return read;
  }

  const { file, isFileNamed, sourceNames, sources } = read;
  const hasArguments = envFile !== undefined || Object.keys(given).length > 0;
  const isAddressed = placeSettings.some((name) => sources.some((source) => source[name]));

  if (isTerminal && !hasArguments && !isAddressed) {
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

  // A variable left over from another project would go unnoticed, and so would `.env` beside arguments. A variable
  // that the file holds too is the file's.
  const isUnnoticed = ({ setting, source }: Origin) => {
    const values = sources[source];
    const isOfFile = values === file || (values === env && env[setting] === file[setting]);

    return isOfFile ? hasArguments && !isFileNamed : values === env;
  };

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
