import { type FailureOutput, nook, ok, type SuccessOutput, type ReadonlyList } from "@thresholdkit/utilities";
import { basename, resolve } from "node:path";

import type { ConfigProblem, Environment } from "./readConfig";

import { argumentName, envFileArgument } from "./readArguments";
import { readSettingsFile } from "./readSettingsFile";
import { type SettingName, settingNames } from "./settingNames";

// Only the name of a variable is repeated in a message.
const REFERENCE = /^\{env:(?<name>[A-Za-z_]\w*)\}$/u;
const REFERENCE_START = "{env:";

// What must not stand in an argument, and the file that can hold it instead.
type Secret = { file: string; held: string };

const password: Secret = { file: "a password file", held: "a password" };

// Only `{env:NAME}` can give one of these as an argument.
const secretSettings: Partial<Record<SettingName, Secret>> = {
  [settingNames.databasePassword]: password,
  [settingNames.databaseMaintenancePassword]: password,
  [settingNames.seedKeyHash]: { file: "a hash file", held: "the hash of a key" }
};

const readValue = ({
  lookUp,
  secret,
  value
}: {
  lookUp: (name: string) => string | undefined;
  // Set when the whole value of the setting is a secret.
  secret: Secret | undefined;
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

  // A URL holds a password inside.
  const held = secret ?? (URL.parse(value)?.password ? password : undefined);

  return held === undefined
    ? ok({ value })
    : nook({
        message: `must not hold ${held.held}, which others could read. Use ${REFERENCE_START}NAME} or ${held.file}`
      });
};

type SettingsResult =
  | FailureOutput<{ problems: ReadonlyList<ConfigProblem> }>
  | SuccessOutput<{
      // Whether an argument names the file.
      isFileNamed: boolean;
      // The one of them that is the file's, empty without a file.
      file: Environment;
      // The strongest first, for `readConfig`.
      sources: ReadonlyList<Environment>;
      // What a problem of a value calls its source, in the same order.
      sourceNames: ReadonlyList<string>;
    }>;

// The sources of the settings of a command: the values given as arguments, a file and the environment. A file that
// `--env-file` names comes before the environment, so that a variable left over in a shell does not beat it. Without one
// the file is `defaultFile`, which may be missing and comes after the environment. A value `{env:NAME}` of an argument is
// the variable NAME of the file or the environment, in the same order.
export const readSettings = async ({
  defaultFile,
  env,
  envFile,
  given = {},
  names
}: {
  defaultFile: string;
  env: Environment;
  // The file that `--env-file` names.
  envFile?: string;
  // The values given as arguments.
  given?: Readonly<Partial<Record<SettingName, string>>>;
  // The settings that this command takes as arguments.
  names: ReadonlyList<SettingName>;
}): Promise<SettingsResult> => {
  const file = await readSettingsFile(resolve(envFile ?? defaultFile));

  if (file === null && envFile !== undefined) {
    return nook({ problems: [{ message: "names a file that does not exist", setting: `--${envFileArgument}` }] });
  }

  const isFileNamed = envFile !== undefined;
  const ofFile = { name: basename(envFile ?? defaultFile), values: file ?? {} };
  const ofEnvironment = { name: "the environment", values: env };
  const beside = isFileNamed ? [ofFile, ofEnvironment] : [ofEnvironment, ofFile];
  const read: Record<string, string> = {};
  const problems: ConfigProblem[] = [];

  for (const name of names) {
    const value = given[name];

    if (value !== undefined) {
      const found = readValue({
        lookUp: (key) => beside.find(({ values }) => values[key])?.values[key],
        secret: secretSettings[name],
        value
      });

      if (found.ok) {
        read[name] = found.value;
      } else {
        problems.push({ message: found.message, setting: `--${argumentName(name)}` });
      }
    }
  }

  return problems.length > 0
    ? nook({ problems })
    : ok({
        file: ofFile.values,
        isFileNamed,
        sourceNames: ["the arguments", ...beside.map(({ name }) => name)],
        sources: [read, ...beside.map(({ values }) => values)]
      });
};
