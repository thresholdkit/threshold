import type { OwnerPolicy } from "@thresholdkit/boot";

import { runCommand, showUsage } from "citty";

import type { RecoverComposition } from "./recoverInstance";

import { defineRecoverCommand, RECOVER_COMMAND } from "./defineRecoverCommand";
import { defineSetupCommand } from "./defineSetupCommand";
import { isCancelled } from "./inquirerPrompts";

// `cancelled` is what a shell gives for a program that Ctrl+C ended.
const exitCodes = { cancelled: 130 } as const;
const HELP_FLAGS = ["--help", "-h"];

// The setup as a command of the process that calls it: with its arguments, its environment and its terminal, and with
// `.env` and `owner.key` in its directory. With `recover` first, it recovers the owner instead, with the new key in
// `recovered-owner.key`. A failure or Ctrl+C sets the exit code of the process.
export const runSetupCommand = async ({
  composition,
  name,
  ownerPolicy
}: {
  composition: RecoverComposition;
  // What the help calls the command: the name in the `bin` of its package.
  name: string;
  // Whether the setup may make a new key for the first owner, or only take a seed key. It has no default.
  ownerPolicy: OwnerPolicy;
}): Promise<void> => {
  const args = process.argv.slice(2);
  // `npx <package> -- --name=value` hands the "--" on.
  const rawArgs = args[0] === "--" ? args.slice(1) : args;
  const setup = defineSetupCommand({ composition, name, ownerPolicy });
  const recover = defineRecoverCommand({ composition });
  // Told apart here: citty would run the setup after its subcommand too.
  const isRecovery = rawArgs[0] === RECOVER_COMMAND;

  if (HELP_FLAGS.some((flag) => rawArgs.includes(flag))) {
    // The setup is given the subcommand for its help only.
    await (isRecovery
      ? showUsage(recover, { meta: { name } })
      : showUsage({ ...setup, subCommands: { [RECOVER_COMMAND]: recover } }));

    return;
  }

  try {
    await (isRecovery ? runCommand(recover, { rawArgs: rawArgs.slice(1) }) : runCommand(setup, { rawArgs }));
  } catch (error) {
    if (!isCancelled(error)) {
      throw error;
    }

    process.exitCode = exitCodes.cancelled;
  }
};
