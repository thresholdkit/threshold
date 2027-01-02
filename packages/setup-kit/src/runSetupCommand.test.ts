// How the command tells the setup and its `recover` apart, and what each takes. Nothing here reaches a database.
import { ownerPolicies } from "@thresholdkit/boot";
import { defineComposition, defineTenancy, instanceOnly } from "@thresholdkit/gateway";
import { settingNames } from "@thresholdkit/settings";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it as base, vi } from "vite-plus/test";
import { z } from "zod";

import { runSetupCommand } from "./runSetupCommand";

const composition = defineComposition({
  modules: [],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});

// What a recovery prints on the settings of these tests.
const TARGET =
  "Recovering the owner of database db at host 127.0.0.1, port 1; login app, with the password of DATABASE_PASSWORD (from settings.env).";
const PLAN = [
  "This will:",
  "  - make a new key the owner of the instance, and write it to <directory>/recovered-owner.key",
  "  - move to it every scope that the old owner holds",
  "  - revoke no key: the old owner's key stops being the owner, and keeps the roles that it is bound to"
];
const REVOKING_PLAN = [
  "This will:",
  "  - make a new key the owner of the instance, and write it to <directory>/recovered-owner.key",
  "  - move to it every scope that the old owner or a key bound at the instance owns",
  "  - revoke the old owner's key and every other key bound at the instance: they stop working"
];
const UNASKABLE =
  "--yes: is required where there is no terminal to ask on: confirmation_required. Nothing was changed.";
const UNANSWERED =
  "DATABASE_URL (from settings.env), DATABASE_PASSWORD (from settings.env): cannot connect: nothing answers at that host and port (ECONNREFUSED)";

// A file that says where nothing answers, named so that no `.env` is read.
const it = base.extend<{ run: (args: ReadonlyArray<string>) => Promise<{ exitCode: unknown; output: string }> }>({
  // oxlint-disable-next-line no-empty-pattern
  run: async ({}, use) => {
    const directory = await mkdtemp(join(tmpdir(), "command-"));
    const envFile = join(directory, "settings.env");
    await writeFile(envFile, "DATABASE_URL=postgres://app@127.0.0.1:1/db\nDATABASE_PASSWORD=unused\n");
    const lines: string[] = [];

    // One that the shell of the tests has would count beside the file.
    for (const name of Object.values(settingNames)) {
      vi.stubEnv(name, undefined);
    }

    const print = (...values: unknown[]) => {
      lines.push(values.join(" "));
    };
    const log = vi.spyOn(console, "log").mockImplementation(print);
    const error = vi.spyOn(console, "error").mockImplementation(print);
    const { argv } = process;
    // `.env` and the key files are looked for here, and not where the tests are run.
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(directory);

    try {
      await use(async (args) => {
        const named = args.map((arg) => (arg === "--env-file" ? `--env-file=${envFile}` : arg));
        process.argv = ["node", "threshold-setup", ...named];
        await runSetupCommand({ composition, name: "threshold-setup", ownerPolicy: ownerPolicies.onStart });

        // The directory has another name in each run.
        return { exitCode: process.exitCode, output: lines.join("\n").replaceAll(directory, "<directory>") };
      });
    } finally {
      process.argv = argv;
      process.exitCode = undefined;
      log.mockRestore();
      error.mockRestore();
      cwd.mockRestore();
      vi.unstubAllEnvs();
      await rm(directory, { force: true, recursive: true });
    }
  }
});

describe("the setup command", () => {
  it("without a subcommand sets up", async ({ run }) => {
    const { exitCode, output } = await run(["--env-file"]);

    expect(output).toContain("Setting up database db at host 127.0.0.1, port 1;");
    expect(output).not.toContain("Recovering");
    expect(exitCode).toBe(1);
  });

  it("without a subcommand does not take the arguments of the recovery", async ({ run }) => {
    const { output } = await run(["--env-file", "--revoke-others"]);

    expect(output).toContain("--revoke-others: is not known here. See --help");
    expect(output).not.toContain("Setting up");
  });

  it("with recover recovers, and does not set up", async ({ run }) => {
    const { exitCode, output } = await run(["recover", "--env-file"]);

    expect(output).toContain("Recovering the owner of database db at host 127.0.0.1, port 1;");
    expect(output).toContain("--yes: is required where there is no terminal to ask on");
    expect(output).not.toContain("Setting up");
    expect(exitCode).toBe(1);
  });

  it("takes recover after the -- that npx hands on", async ({ run }) => {
    const { output } = await run(["--", "recover", "--env-file"]);

    expect(output).toContain("Recovering the owner of");
  });

  it("with --revoke-others says that the other keys stop working", async ({ run }) => {
    const { output } = await run(["recover", "--env-file", "--revoke-others"]);

    expect(output).toContain("every other key bound at the instance: they stop working");
  });

  it("with --yes goes on without asking", async ({ run }) => {
    const { output } = await run(["recover", "--env-file", "--yes"]);

    expect(output).toContain("cannot connect: nothing answers");
    expect(output).not.toContain("confirmation_required");
  });

  it("refuses an argument that the recovery does not have", async ({ run }) => {
    const { output } = await run(["recover", "--env-file", "--revoke-other"]);

    expect(output).toContain("--revoke-other: is not known here. See --help");
    expect(output).not.toContain("Recovering");
  });

  // The file does not exist, so reading the settings would say so.
  it.for<{ args: string[]; said: string }>([
    { args: ["--yes=no"], said: "--yes: takes no value" },
    { args: ["--yes=0"], said: "--yes: takes no value" },
    { args: ["--yes=false"], said: "--yes: takes no value" },
    { args: ["--yes=true"], said: "--yes: takes no value" },
    { args: ["--yes="], said: "--yes: takes no value" },
    { args: ["--revoke-others=no"], said: "--revoke-others: takes no value" },
    { args: ["--revoke-others=0"], said: "--revoke-others: takes no value" },
    { args: ["--revokeOthers=no"], said: "--revoke-others: takes no value" },
    { args: ["--yes=no", "--yes"], said: "--yes: takes no value" },
    { args: ["--yes", "--yes=no"], said: "--yes: takes no value" },
    {
      args: ["--", "--yes=no"],
      said: "argument 3: is a value without its name. It is not shown, as it may hold a password"
    },
    {
      args: ["--yes", "no"],
      said: "--yes: takes no value\nthe value after --yes: is a value without its name. It is not shown, as it may hold a password"
    },
    {
      args: ["--revoke-others", "no"],
      said: "--revoke-others: takes no value\nthe value after --revoke-others: is a value without its name. It is not shown, as it may hold a password"
    }
  ])("refuses recover $args before it reads a setting", async ({ args, said }, { run }) => {
    const { exitCode, output } = await run(["recover", "--env-file=missing.env", ...args]);

    expect(output).toBe(said);
    expect(exitCode).toBe(1);
  });

  it.for<{ args: string[]; said: string[] }>([
    { args: ["--no-yes"], said: [TARGET, ...PLAN, UNASKABLE] },
    { args: ["--yes", "--no-yes"], said: [TARGET, ...PLAN, UNASKABLE] },
    { args: ["--no-revoke-others"], said: [TARGET, ...PLAN, UNASKABLE] },
    { args: ["--revoke-others", "--no-revoke-others"], said: [TARGET, ...PLAN, UNASKABLE] },
    { args: ["--yes", "--yes"], said: [TARGET, ...PLAN, UNANSWERED] },
    { args: ["--revoke-others", "--revoke-others"], said: [TARGET, ...REVOKING_PLAN, UNASKABLE] }
  ])("takes recover $args", async ({ args, said }, { run }) => {
    const { output } = await run(["recover", "--env-file", ...args]);

    expect(output).toBe(said.join("\n"));
  });

  it.for<{ args: string[]; said: string }>([
    {
      args: ["--env-file"],
      said: "the value after --env-file: is a value without its name. It is not shown, as it may hold a password"
    },
    {
      args: ["recover", "--env-file"],
      said: "the value after --env-file: is a value without its name. It is not shown, as it may hold a password"
    }
  ])("never repeats a value without its name, with $args", async ({ args, said }, { run }) => {
    const { output } = await run([...args, "postgres://app:hunter2@127.0.0.1/db"]);

    expect(output).toBe(said);
  });

  it("lists recover in its help", async ({ run }) => {
    const { output } = await run(["--help"]);

    expect(output).toContain("threshold-setup [OPTIONS] recover");
  });

  it("shows the arguments of the recovery in the help of recover", async ({ run }) => {
    const { output } = await run(["recover", "--help"]);

    expect(output).toContain("threshold-setup recover");
    expect(output).toContain("--revoke-others");
    expect(output).toContain("--yes");
  });
});
