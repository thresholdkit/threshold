#!/usr/bin/env node
// The `threshold` command, with the arguments, the directory, the environment and the terminal of this process.
import { runThreshold } from "./command/runThreshold";

process.exitCode = await runThreshold({
  args: process.argv.slice(2),
  directory: process.cwd(),
  env: process.env,
  write: ({ isError, line }) => (isError ? process.stderr : process.stdout).write(`${line}\n`)
});
