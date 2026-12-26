import type { Composition } from "@thresholdkit/gateway";

import { printProblems } from "../config/printProblems";
import { readSettings } from "../config/readSettings";
import { startServer } from "./startServer";

const SETTINGS_FILE = ".env";
const exitCodes = { done: 0, failed: 1 } as const;

// Starts the server as a command of the process that calls it: with its environment, and `.env` in its directory or the
// file that `--env-file` names. Gives the exit code, which the process ends with once the server has stopped.
export const runStartCommand = async <TenantRef, Kind extends string>({
  composition
}: {
  composition: Composition<TenantRef, Kind>;
}): Promise<number> => {
  const read = await readSettings({
    args: process.argv.slice(2),
    defaultFile: SETTINGS_FILE,
    env: process.env,
    names: []
  });

  if (!read.ok) {
    printProblems({ output: console, problems: read.problems });

    return exitCodes.failed;
  }

  const { sourceNames, sources } = read;
  const server = await startServer({ composition, output: console, sourceNames, sources });

  return server === undefined ? exitCodes.failed : exitCodes.done;
};
