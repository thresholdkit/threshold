import { type FailureOutput, nook, ok, type SuccessOutput } from "@thresholdkit/utilities";
import { parseArgs } from "node:util";

import type { ConfigProblem } from "./readConfig";

// What may be repeated in a message. Anything else can be a misplaced value, such as a URL with its password, or a
// password behind a single dash.
const LONG_NAME = /^--[A-Za-z][\w-]*$/u;
const ARGUMENTS = "arguments";

export type ArgumentsResult = SuccessOutput<{ given: ReadonlyMap<string, string> }> | ArgumentsRefusal;
export type ArgumentsRefusal = FailureOutput<{ problems: readonly ConfigProblem[] }>;

// The arguments of a command, written `--name value` or `--name=value`, by name. A refusal never repeats a value.
export const readArguments = ({
  args,
  known
}: {
  args: readonly string[];
  // With their dashes.
  known: readonly string[];
}): ArgumentsResult => {
  const { tokens } = parseArgs({
    allowPositionals: true,
    // `vp run setup -- --name=value` hands the "--" on.
    args: args[0] === "--" ? args.slice(1) : [...args],
    options: Object.fromEntries(known.map((name) => [name.slice("--".length), { type: "string" as const }])),
    // Its own refusals would print a misplaced value.
    strict: false,
    tokens: true
  });
  const given = new Map<string, string>();
  const problems: ConfigProblem[] = [];

  for (const token of tokens) {
    if (token.kind !== "option") {
      problems.push({ message: "hold a value without its name. Write --name=value", setting: ARGUMENTS });
    } else if (!known.includes(token.rawName)) {
      const setting = LONG_NAME.test(token.rawName) ? token.rawName : ARGUMENTS;
      problems.push({ message: `not known here. Use ${known.join(", ")}`, setting });
    } else if (given.has(token.rawName)) {
      problems.push({ message: "is given more than once", setting: token.rawName });
    } else {
      // A name where the value should be means that the value was forgotten.
      const isForgotten = token.value === undefined || (!token.inlineValue && token.value.startsWith("--"));
      given.set(token.rawName, isForgotten ? "" : token.value);
    }
  }

  const empty = [...given].flatMap(([setting, value]) =>
    value === "" ? [{ message: "needs a value. In PowerShell, quote '{env:NAME}'", setting }] : []
  );

  // A value behind one dash is read as many arguments with the same problem.
  const all = new Map([...problems, ...empty].map((problem) => [`${problem.setting}: ${problem.message}`, problem]));

  return all.size > 0 ? nook({ problems: [...all.values()] }) : ok({ given });
};
