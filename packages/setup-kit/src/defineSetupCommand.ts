import { printProblems } from "@thresholdkit/settings";
import { defineCommand } from "citty";
import { resolve } from "node:path";

import type { SetupComposition } from "./setupInstance";

import { inquirerPrompts } from "./inquirerPrompts";
import { runSetup } from "./runSetup";

const KEY_FILE = "owner.key";
const SETTINGS_FILE = ".env";
const exitCodes = { failed: 1 } as const;

// The command of the setup of one composition. A failure sets the exit code of the process.
export const defineSetupCommand = ({
  composition,
  name
}: {
  composition: SetupComposition;
  // What the help calls the command: the name in the `bin` of its package.
  name: string;
}) =>
  defineCommand({
    meta: {
      description:
        "Prepares a PostgreSQL database for this server. On a terminal it asks for what it needs. Without one, or when a setting already says where the database is, it works from the environment and .env.",
      name
    },
    run: async () => {
      const result = await runSetup({
        composition,
        env: process.env,
        isTerminal: process.stdin.isTTY && process.stdout.isTTY,
        keyFile: resolve(KEY_FILE),
        prompts: inquirerPrompts,
        report: (line) => console.log(line),
        settingsFile: resolve(SETTINGS_FILE)
      });

      if (!result.ok) {
        printProblems({ output: console, problems: result.problems });
        process.exitCode = exitCodes.failed;
      }
    }
  });
