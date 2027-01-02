import { type FailureOutput, type SuccessOutput } from "@thresholdkit/utilities";
import { defineCommand, renderUsage, runCommand } from "citty";
import { stripVTControlCharacters } from "node:util";

import type { Environment } from "../config/readCommandSettings";

import { commandErrorCodes, type CommandFailure } from "./commandFailure";
import { generateStructure } from "./generateStructure";
import { migrateLatest } from "./migrateLatest";
import { newMigration } from "./newMigration";
import { CommandStopError, NAME, strictArguments } from "./strictArguments";

const exitCodes = { done: 0, failed: 1 } as const;

const description = [
  "The command of the Threshold SDK.",
  "The server and the API key come from threshold.config.ts, else from THRESHOLD_HOST and THRESHOLD_KEY."
].join(" ");

type Result = SuccessOutput<{ line: string }> | FailureOutput<{ failure: CommandFailure }>;

type Write = (output: { line: string; isError: boolean }) => void;

const describeFailure = ({ code, message, requestId }: CommandFailure) => {
  // Not a failure: the server may have done what was asked.
  const title = code === commandErrorCodes.outcomeUnknown ? "Outcome unknown" : "Failed";

  return `${title} (${code}): ${message}${requestId === null ? "" : ` Request id: ${requestId}.`}`;
};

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

  const report = (result: Result) => (result.ok ? print({ isError: false, line: result.line }) : fail(result.failure));

  // Each `meta.name` is the whole command, which is what its help and its failures call it.
  const generate = defineCommand({
    meta: { description: "Writes the structure of the server's grants", name: `${NAME} generate` },
    plugins: [strictArguments],
    run: async () =>
      report(await generateStructure({ directory, env, report: (line) => print({ isError: false, line }) }))
  });
  const migrateNew = defineCommand({
    args: {
      name: {
        description: "Required. The name of the migration, such as add_sso",
        // The plugin requires it: citty would do so before any plugin, with its own message.
        required: false,
        type: "positional"
      }
    },
    meta: { description: "Writes an empty migration file", name: `${NAME} migrate new` },
    plugins: [strictArguments],
    run: async ({ args: { name } }) => report(await newMigration({ directory, given: name ?? "" }))
  });
  const migrateLatestCommand = defineCommand({
    args: {
      "dry-run": { description: "Checks the pending migrations on the server, and changes nothing", type: "boolean" }
    },
    meta: { description: "Applies the pending migration files", name: `${NAME} migrate latest` },
    plugins: [strictArguments],
    run: async ({ args }) =>
      report(
        await migrateLatest({
          directory,
          env,
          isDryRun: args["dry-run"] === true,
          report: (line) => print({ isError: false, line })
        })
      )
  });
  const migrate = defineCommand({
    meta: { description: "Writes the migrations of the grants", name: `${NAME} migrate` },
    plugins: [strictArguments],
    subCommands: { latest: migrateLatestCommand, new: migrateNew }
  });
  const main = defineCommand({
    meta: { description, name: NAME },
    plugins: [strictArguments],
    subCommands: { generate, migrate }
  });

  // `npx <package> -- <command>` hands the "--" on.
  const rawArgs = args[0] === "--" ? args.slice(1) : [...args];

  try {
    await runCommand(main, { rawArgs });
  } catch (error) {
    if (!(error instanceof CommandStopError)) {
      throw error;
    }

    if (error.failure === null) {
      print({ isError: false, line: await renderUsage(error.command) });
    } else {
      fail(error.failure);
    }
  }

  return exitCode;
};
