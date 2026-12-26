import { printProblems } from "@thresholdkit/server";
import { resolve } from "node:path";

import type { SetupComposition } from "./setupInstance";

import { inquirerPrompts, isCancelled } from "./inquirerPrompts";
import { runSetup } from "./runSetup";

const KEY_FILE = "owner.key";
const SETTINGS_FILE = ".env";
// `cancelled` is what a shell gives for a program that Ctrl+C ended.
const exitCodes = { cancelled: 130, done: 0, failed: 1 } as const;

// The setup as a command of the process that calls it: with its environment and its terminal, and with `.env` and
// `owner.key` in its directory. Gives the exit code.
export const runSetupCommand = async ({ composition }: { composition: SetupComposition }): Promise<number> => {
  try {
    const result = await runSetup({
      composition,
      env: process.env,
      isTerminal: process.stdin.isTTY && process.stdout.isTTY,
      keyFile: resolve(KEY_FILE),
      prompts: inquirerPrompts,
      report: (line) => console.log(line),
      settingsFile: resolve(SETTINGS_FILE)
    });

    if (result.ok) {
      return exitCodes.done;
    }

    printProblems({ output: console, problems: result.problems });

    return exitCodes.failed;
  } catch (error) {
    if (isCancelled(error)) {
      return exitCodes.cancelled;
    }

    throw error;
  }
};
