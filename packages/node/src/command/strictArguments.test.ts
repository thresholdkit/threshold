import { defineCommand, runCommand } from "citty";
import { describe, expect, it, vi } from "vite-plus/test";

import { commandErrorCodes } from "./commandFailure";
import { strictArguments } from "./strictArguments";

const commandsOf = (run: () => void) =>
  defineCommand({
    plugins: [strictArguments],
    subCommands: {
      latest: defineCommand({ args: { "dry-run": { type: "boolean" } }, plugins: [strictArguments], run })
    }
  });

describe("the strict arguments of a command", () => {
  it.each([
    { code: commandErrorCodes.unknownOption, rawArgs: ["latest", "--dryrun"] },
    { code: commandErrorCodes.unknownOption, rawArgs: ["--dry-run", "latest"] },
    { code: commandErrorCodes.unknownArgument, rawArgs: ["latest", "now"] }
  ])("refuses $rawArgs and does not run", async ({ code, rawArgs }) => {
    const run = vi.fn<() => void>();

    await expect(runCommand(commandsOf(run), { rawArgs })).rejects.toMatchObject({ failure: { code } });
    expect(run).not.toHaveBeenCalled();
  });

  it.each([{ rawArgs: ["latest"] }, { rawArgs: ["latest", "--dry-run"] }, { rawArgs: ["latest", "--no-dry-run"] }])(
    "runs $rawArgs",
    async ({ rawArgs }) => {
      const run = vi.fn<() => void>();

      await runCommand(commandsOf(run), { rawArgs });

      expect(run).toHaveBeenCalledOnce();
    }
  );
});
