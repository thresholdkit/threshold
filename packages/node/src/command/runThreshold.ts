import type { ReadonlyList } from "@thresholdkit/utilities";

import { type CommandDef, defineCommand, renderUsage, runCommand } from "citty";
import { stripVTControlCharacters } from "node:util";

import type { Environment } from "../config/readCommandSettings";

import { commandErrorCodes, type CommandFailure, failed } from "./commandFailure";
import { generateStructure } from "./generateStructure";

const NAME = "threshold";
const exitCodes = { done: 0, failed: 1 } as const;
const HELP_FLAGS = ["--help", "-h"];

const description = [
  "The command of the Threshold SDK.",
  "The server and the API key come from threshold.config.ts, else from THRESHOLD_HOST and THRESHOLD_KEY."
].join(" ");

type Write = (output: { line: string; isError: boolean }) => void;

const describeFailure = ({ code, message, requestId }: CommandFailure) =>
  `Failed (${code}): ${message}${requestId === null ? "" : ` Request id: ${requestId}.`}`;

// What is wrong with the arguments, or null. None of them is repeated, as any of them can be a key.
const checkArguments = ({ args, commands }: { args: ReadonlyList<string>; commands: object }) => {
  if (args.some((argument) => argument.startsWith("-"))) {
    return failed({
      code: commandErrorCodes.unknownOption,
      message: `Unknown option. \`${NAME} --help\` shows what there is.`
    });
  }

  const [command, ...rest] = args;

  if (command !== undefined && !Object.hasOwn(commands, command)) {
    return failed({
      code: commandErrorCodes.unknownCommand,
      message: `Unknown command. \`${NAME} --help\` lists the commands.`
    });
  }

  return rest.length > 0
    ? failed({ code: commandErrorCodes.unknownArgument, message: `\`${NAME} ${command}\` takes no arguments.` })
    : null;
};

/** The `threshold` command as a function, which returns the exit code and leaves the process as it is. */
export const runThreshold = async ({
  args,
  directory,
  env,
  write
}: {
  args: ReadonlyList<string>;
  /** Where `threshold.config.ts` is, and what paths start from. */
  directory: string;
  env: Environment;
  /** Takes each line of the output, with whether it belongs to stderr. */
  write: Write;
}): Promise<number> => {
  let exitCode: number = exitCodes.done;
  const print: Write = ({ isError, line }) => write({ isError, line: stripVTControlCharacters(line) });
  const fail = (failure: CommandFailure) => {
    // One line, whatever the server sent.
    print({ isError: true, line: describeFailure(failure).replaceAll(/\s+/g, " ") });
    exitCode = exitCodes.failed;
  };

  const commands: Record<string, CommandDef> = {
    generate: defineCommand({
      meta: { description: "Writes the structure of the server's grants", name: "generate" },
      run: async () => {
        const result = await generateStructure({ directory, env });

        if (result.ok) {
          print({ isError: false, line: result.line });
        } else {
          fail(result.failure);
        }
      }
    })
  };
  const main = defineCommand({ meta: { description, name: NAME }, subCommands: commands });

  // `npx <package> -- <command>` hands the "--" on.
  const rawArgs = args[0] === "--" ? args.slice(1) : [...args];
  const isHelp = rawArgs.some((argument) => HELP_FLAGS.includes(argument));

  if (isHelp || rawArgs.length === 0) {
    const [first = ""] = rawArgs;
    const command = Object.hasOwn(commands, first) ? commands[first] : undefined;
    print({ isError: false, line: await (command ? renderUsage(command, main) : renderUsage(main)) });

    return exitCode;
  }

  const wrong = checkArguments({ args: rawArgs, commands });

  if (wrong) {
    fail(wrong.failure);
  } else {
    await runCommand(main, { rawArgs });
  }

  return exitCode;
};
