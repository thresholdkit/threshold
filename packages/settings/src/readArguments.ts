import { type FailureOutput, nook, ok, type SuccessOutput } from "@thresholdkit/utilities";

import type { ConfigProblem } from "./readConfig";
import type { SettingName } from "./settingNames";

// The argument of a command that names its file of settings.
export const envFileArgument = "env-file";

// How a command declares it, for the parser of its command line.
export const envFileArguments = {
  [envFileArgument]: { description: "A file of settings in place of .env", type: "string", valueHint: "path" }
} as const;

// Every setting is an argument too: DATABASE_URL is --database-url.
export const argumentName = (setting: SettingName) => setting.toLowerCase().replaceAll("_", "-");

// A parser gives a name with dashes under its camel case too.
const toCamelCase = (name: string) => name.replace(/-(?<letter>\w)/gu, (_, letter: string) => letter.toUpperCase());

type ArgumentsResult =
  | FailureOutput<{ problems: readonly ConfigProblem[] }>
  | SuccessOutput<{
      // The file that `--env-file` names.
      envFile?: string;
      // The values given as arguments.
      given: Readonly<Partial<Record<SettingName, string>>>;
    }>;

// What a parser made of the command line of a command that takes `--env-file` and the settings of `names`. A parser takes
// whatever it is given, so what the command does not have, or has no value for, is refused here.
export const readArguments = ({
  args: { _: stray, ...values },
  names
}: {
  // By name, and in `_` those that have none.
  args: Readonly<Record<string, unknown>> & { _: readonly string[] };
  // The settings that the command takes as arguments.
  names: readonly SettingName[];
}): ArgumentsResult => {
  const taken = [envFileArgument, ...names.map(argumentName)];
  const known = new Set(taken.flatMap((name) => [name, toCamelCase(name)]));
  const unknown = Object.keys(values).filter((name) => !known.has(name));
  // An empty value, `false` from `--no-`, or the next argument taken as the value.
  const forgotten = taken.filter((name) => {
    const value = values[name];

    return value !== undefined && (typeof value !== "string" || value === "" || value.startsWith("--"));
  });
  const problems = [
    ...unknown.map((name) => ({ message: "is not known here. See --help", setting: `--${name}` })),
    ...forgotten.map((name) => ({ message: "needs a value", setting: `--${name}` })),
    ...stray.map((value) => ({ message: "is a value without its name", setting: value }))
  ];

  if (problems.length > 0) {
    return nook({ problems });
  }

  const valueOf = (name: string) => {
    const value = values[name];

    return typeof value === "string" ? value : undefined;
  };
  const given: Partial<Record<SettingName, string>> = {};

  for (const setting of names) {
    const value = valueOf(argumentName(setting));

    if (value !== undefined) {
      given[setting] = value;
    }
  }

  return ok({ envFile: valueOf(envFileArgument), given });
};
