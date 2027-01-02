import { type FailureOutput, nook, ok, type SuccessOutput, unique, type ReadonlyList } from "@thresholdkit/utilities";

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

// Where the names end: after a "--" everything is a value.
const endOfNames = (rawArgs: readonly string[]) => (rawArgs.includes("--") ? rawArgs.indexOf("--") : rawArgs.length);

// A parser reads every value of a flag but "false" as yes, so a flag is refused with any. Read from the command line
// as typed, since of a flag given twice the parser keeps only the last.
const hasValue = ({ flag, rawArgs }: { flag: string; rawArgs: ReadonlyList<string> }) => {
  const spellings = [`--${flag}`, `--${toCamelCase(flag)}`];

  return rawArgs
    .slice(0, endOfNames(rawArgs))
    .some((argument, index) =>
      spellings.some(
        (spelling) =>
          argument.startsWith(`${spelling}=`) ||
          (argument === spelling && rawArgs[index + 1]?.startsWith("-") === false)
      )
    );
};

// Where a value without a name stands: after the argument before it when that is one of the command's, and else by its
// position. It is never repeated, since it may be a password.
const placeStrays = ({
  known,
  named,
  rawArgs,
  strays
}: {
  // Every argument of the command, and those of them that take the next one as their value.
  known: ReadonlySet<string>;
  named: ReadonlySet<string>;
  rawArgs: ReadonlyList<string>;
  strays: ReadonlyList<string>;
}) => {
  const end = endOfNames(rawArgs);
  const nameBefore = (index: number) => (index < end ? (rawArgs[index - 1] ?? "") : "");
  const isTaken = (index: number) => nameBefore(index).startsWith("--") && named.has(nameBefore(index).slice(2));
  let next = 0;

  return strays.map((stray) => {
    const index = rawArgs.findIndex((argument, at) => at >= next && argument === stray && !isTaken(at));
    const [before = ""] = nameBefore(index).split("=");
    next = index + 1;

    return before.startsWith("--") && known.has(before.slice(2))
      ? `the value after ${before}`
      : `argument ${index + 1}`;
  });
};

// Only a name is repeated: `--no-password=x` is a name to the parser, and `-abc` is its letters, which may spell a
// password.
const toUnknownSetting = (name: string) => (name.length === 1 ? "a single dash" : `--${name.split("=")[0]}`);

type ArgumentsResult =
  | FailureOutput<{ problems: ReadonlyList<ConfigProblem> }>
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
  flags = [],
  names,
  rawArgs
}: {
  // By name, and in `_` those that have none.
  args: Readonly<Record<string, unknown>> & { _: ReadonlyList<string> };
  // The arguments that take no value, which are not among `args`.
  flags?: ReadonlyList<string>;
  // The settings that the command takes as arguments.
  names: ReadonlyList<SettingName>;
  // The command line that `args` were read from.
  rawArgs: ReadonlyList<string>;
}): ArgumentsResult => {
  const taken = [envFileArgument, ...names.map(argumentName)];
  const known = new Set(taken.flatMap((name) => [name, toCamelCase(name)]));
  const unknown = Object.keys(values).filter((name) => !known.has(name));
  // An empty value, `false` from `--no-`, or the next argument taken as the value.
  const forgotten = taken.filter((name) => {
    const value = values[name];

    return value !== undefined && (typeof value !== "string" || value === "" || value.startsWith("--"));
  });
  const valued = flags.filter((flag) => hasValue({ flag, rawArgs }));
  const strayPlaces = placeStrays({
    known: new Set([...known, ...flags]),
    named: known,
    rawArgs,
    strays: stray
  });
  const problems = [
    ...valued.map((name) => ({ message: "takes no value", setting: `--${name}` })),
    ...unique(unknown.map(toUnknownSetting)).map((setting) => ({ message: "is not known here. See --help", setting })),
    ...forgotten.map((name) => ({ message: "needs a value", setting: `--${name}` })),
    ...strayPlaces.map((place) => ({
      message: "is a value without its name. It is not shown, as it may hold a password",
      setting: place
    }))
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
