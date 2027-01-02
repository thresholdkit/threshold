import { renderUsage } from "citty";
import { stripVTControlCharacters } from "node:util";

import type { Environment } from "../config/readCommandSettings";
import type { CommandFailure } from "./commandFailure";

import { findCommand, type CommandGroup, toUsage } from "./commandTree";
import { generateStructure } from "./generateStructure";
import { newMigration } from "./newMigration";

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

/** The `threshold` command as a function, which returns the exit code and leaves the process as it is. */
export const runThreshold = async ({
  args,
  directory,
  env,
  write
}: {
  args: ReadonlyArray<string>;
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

  const main: CommandGroup = {
    commands: {
      generate: {
        description: "Writes the structure of the server's grants",
        run: async () => generateStructure({ directory, env })
      },
      migrate: {
        commands: {
          new: {
            argument: "name",
            description: "Writes an empty migration file",
            run: async ({ argument }) => newMigration({ directory, given: argument })
          }
        },
        description: "Writes the migrations of the grants"
      }
    },
    description
  };

  // `npx <package> -- <command>` hands the "--" on.
  const rawArgs = args[0] === "--" ? args.slice(1) : args;
  const isHelp = rawArgs.some((argument) => HELP_FLAGS.includes(argument));
  const found = findCommand({
    args: rawArgs.filter((argument) => !HELP_FLAGS.includes(argument)),
    isHelp,
    main,
    name: NAME
  });

  if (!found.ok) {
    fail(found.failure);

    return exitCode;
  }

  if (found.run === null) {
    print({ isError: false, line: await renderUsage(...toUsage(found.path)) });

    return exitCode;
  }

  const result = await found.run();

  if (result.ok) {
    print({ isError: false, line: result.line });
  } else {
    fail(result.failure);
  }

  return exitCode;
};
