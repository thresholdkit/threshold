import type { OwnerPolicy } from "@thresholdkit/boot";

import {
  argumentName,
  connectionSettings,
  envFileArguments,
  printProblems,
  readArguments,
  seedKeySettings,
  settingNames
} from "@thresholdkit/settings";
import { defineCommand, type StringArgDef } from "citty";
import { resolve } from "node:path";

import type { SetupComposition } from "./setupInstance";

import { inquirerPrompts } from "./inquirerPrompts";
import { runSetup } from "./runSetup";

const KEY_FILE = "owner.key";
const SETTINGS_FILE = ".env";
const exitCodes = { failed: 1 } as const;

const argumentSettings = [...connectionSettings, ...seedKeySettings];

const commandArguments: Record<string, StringArgDef> = {
  ...envFileArguments,
  ...Object.fromEntries(
    argumentSettings.map((setting): [string, StringArgDef] => [
      argumentName(setting),
      { description: `Sets ${setting}`, type: "string" }
    ])
  )
};

const description = [
  "Prepares a PostgreSQL database for this server. On a terminal and without arguments, it asks for what it needs.",
  "Each value comes from the first that gives it: with --env-file an argument, that file, the environment; without it an argument, the environment, .env.",
  "The parts of a URL count as values of their own, and a new address of the server holds for the maintenance connection too.",
  "A value {env:NAME} is the variable NAME of the file or the environment, in the order above. A password is taken only that way.",
  `${settingNames.seedKeyHash}, the SHA-256 of a key of your own, makes that key the first owner, and no key file is written. As an argument it is taken only as {env:NAME}.`
].join("\n");

// The command of the setup of one composition. A failure sets the exit code of the process.
export const defineSetupCommand = ({
  composition,
  name,
  ownerPolicy
}: {
  composition: SetupComposition;
  // What the help calls the command: the name in the `bin` of its package.
  name: string;
  ownerPolicy: OwnerPolicy;
}) =>
  defineCommand({
    args: commandArguments,
    meta: { description, name },
    run: async ({ args }) => {
      const read = readArguments({ args, names: argumentSettings });
      const result = read.ok
        ? await runSetup({
            composition,
            env: process.env,
            envFile: read.envFile,
            given: read.given,
            isTerminal: process.stdin.isTTY && process.stdout.isTTY,
            keyFile: resolve(KEY_FILE),
            ownerPolicy,
            prompts: inquirerPrompts,
            report: (line) => console.log(line),
            settingsFile: resolve(SETTINGS_FILE)
          })
        : read;

      if (!result.ok) {
        printProblems({ output: console, problems: result.problems });
        process.exitCode = exitCodes.failed;
      }
    }
  });
