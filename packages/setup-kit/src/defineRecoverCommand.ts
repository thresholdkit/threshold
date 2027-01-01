import { connectionSettings, envFileArguments, printProblems, readArguments } from "@thresholdkit/settings";
import { type BooleanArgDef, defineCommand, type StringArgDef } from "citty";
import { resolve } from "node:path";

import type { RecoverComposition } from "./recoverInstance";

import { defineSettingArguments } from "./defineSettingArguments";
import { CONFIRM_ARGUMENT } from "./describeRecoverProblem";
import { inquirerRecoverPrompts } from "./inquirerPrompts";
import { runRecover } from "./runRecover";

export const RECOVER_COMMAND = "recover";
// Not the setup's `owner.key`, which is often still there.
const KEY_FILE = "recovered-owner.key";
const SETTINGS_FILE = ".env";
const REVOKE_ARGUMENT = "revoke-others";
const exitCodes = { failed: 1 } as const;

const commandArguments = {
  ...envFileArguments,
  ...defineSettingArguments(connectionSettings),
  [CONFIRM_ARGUMENT]: { description: "Goes on without asking. Required without a terminal", type: "boolean" },
  [REVOKE_ARGUMENT]: {
    description: "Revokes the old owner's key and every other key bound at the instance",
    type: "boolean"
  }
} satisfies Record<string, BooleanArgDef | StringArgDef>;

const description = [
  "Makes a new key the owner of the instance, for an owner key that is lost or has leaked, and writes it to a file.",
  "It needs the login that owns the tables. The settings of the connection come as for the setup."
].join("\n");

// The command that recovers the owner of one composition. A failure sets the exit code of the process.
export const defineRecoverCommand = ({ composition }: { composition: RecoverComposition }) =>
  defineCommand({
    args: commandArguments,
    meta: { description, name: RECOVER_COMMAND },
    run: async ({ args, rawArgs }) => {
      // The parser gives a name with dashes under its camel case too.
      const { [REVOKE_ARGUMENT]: revokeOthers, revokeOthers: _, [CONFIRM_ARGUMENT]: yes, ...values } = args;
      const read = readArguments({
        args: values,
        flags: [REVOKE_ARGUMENT, CONFIRM_ARGUMENT],
        names: connectionSettings,
        rawArgs
      });
      const result = read.ok
        ? await runRecover({
            composition,
            env: process.env,
            envFile: read.envFile,
            given: read.given,
            isTerminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
            keyFile: resolve(KEY_FILE),
            prompts: inquirerRecoverPrompts,
            report: (line) => console.log(line),
            revokeOthers: revokeOthers === true,
            settingsFile: resolve(SETTINGS_FILE),
            yes: yes === true
          })
        : read;

      if (!result.ok) {
        printProblems({ output: console, problems: result.problems });
        process.exitCode = exitCodes.failed;
      }
    }
  });
