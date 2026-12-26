import { type FailureOutput, nook, ok, type SuccessOutput } from "@thresholdkit/utilities";
import { basename, resolve } from "node:path";

import type { ConfigProblem, Environment } from "./readConfig";

import { type ArgumentsRefusal, readArguments } from "./readArguments";
import { readSettingsFile } from "./readSettingsFile";
import { type SettingName, settingNames } from "./settingNames";

const ENV_FILE = "--env-file";
// Only the name of a variable is repeated in a message.
const REFERENCE = /^\{env:(?<name>[A-Za-z_]\w*)\}$/u;
const REFERENCE_START = "{env:";

const passwordSettings: readonly SettingName[] = [
  settingNames.databasePassword,
  settingNames.databaseMaintenancePassword
];

// Every setting is an argument too: DATABASE_URL is --database-url.
const toArgument = (setting: SettingName) => `--${setting.toLowerCase().replaceAll("_", "-")}`;

export const argumentsOf = (settings: readonly SettingName[]) => [ENV_FILE, ...settings.map(toArgument)];

const readValue = ({
  isPassword,
  lookUp,
  value
}: {
  isPassword: boolean;
  lookUp: (name: string) => string | undefined;
  value: string;
}): SuccessOutput<{ value: string }> | FailureOutput<{ message: string }> => {
  const name = REFERENCE.exec(value)?.groups?.name;

  if (name !== undefined) {
    const found = lookUp(name);

    return found ? ok({ value: found }) : nook({ message: `reads ${name}, which is not set or is empty` });
  }

  if (value.includes(REFERENCE_START)) {
    return nook({
      message: `takes ${REFERENCE_START}NAME} only as its whole value, where NAME is letters, digits and _`
    });
  }

  return isPassword || URL.parse(value)?.password
    ? nook({
        message: `must not hold a password, which others could read. Use ${REFERENCE_START}NAME} or a password file`
      })
    : ok({ value });
};

type SettingsResult =
  | ArgumentsRefusal
  | SuccessOutput<{
      // Whether an argument names the file.
      isFileNamed: boolean;
      // The one of them that is the file's, empty without a file.
      file: Environment;
      // The strongest first, for `readConfig`.
      sources: readonly Environment[];
      // What a problem of a value calls its source, in the same order.
      sourceNames: readonly string[];
    }>;

// The sources of the settings of a command: its arguments, a file and the environment. A file that `--env-file` names
// comes before the environment, so that a variable left over in a shell does not beat it. Without one the file is
// `defaultFile`, which may be missing and comes after the environment. A value `{env:NAME}` of an argument is the
// variable NAME of the file or the environment, in the same order.
export const readSettings = async ({
  args,
  defaultFile,
  env,
  names
}: {
  args: readonly string[];
  defaultFile: string;
  env: Environment;
  // The settings that this command takes as arguments.
  names: readonly SettingName[];
}): Promise<SettingsResult> => {
  const read = readArguments({ args, known: argumentsOf(names) });

  if (!read.ok) {
    return read;
  }

  const namedFile = read.given.get(ENV_FILE);
  const file = await readSettingsFile(resolve(namedFile ?? defaultFile));

  if (file === null && namedFile !== undefined) {
    return nook({ problems: [{ message: "names a file that does not exist", setting: ENV_FILE }] });
  }

  const isFileNamed = namedFile !== undefined;
  const ofFile = { name: basename(namedFile ?? defaultFile), values: file ?? {} };
  const ofEnvironment = { name: "the environment", values: env };
  const beside = isFileNamed ? [ofFile, ofEnvironment] : [ofEnvironment, ofFile];
  const given: Record<string, string> = {};
  const problems: ConfigProblem[] = [];

  for (const name of names) {
    const argument = toArgument(name);
    const value = read.given.get(argument);

    if (value !== undefined) {
      const found = readValue({
        isPassword: passwordSettings.includes(name),
        lookUp: (key) => beside.find(({ values }) => values[key])?.values[key],
        value
      });

      if (found.ok) {
        given[name] = found.value;
      } else {
        problems.push({ message: found.message, setting: argument });
      }
    }
  }

  return problems.length > 0
    ? nook({ problems })
    : ok({
        file: ofFile.values,
        isFileNamed,
        sourceNames: ["the arguments", ...beside.map(({ name }) => name)],
        sources: [given, ...beside.map(({ values }) => values)]
      });
};
