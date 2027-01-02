import { chmod, mkdir } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, vi } from "vite-plus/test";

import { configOf, itWithProject } from "./project.testUtils";
import { runThreshold } from "./runThreshold";

const NOW = 1_795_600_000_000;
const FILE = `src/threshold/migrations/${NOW}_add-sso.ts`;
// With the time before it, longer than the 255 characters that a name can have.
const TOO_LONG = 250;
const READ_ONLY = 0o500;
const WRITABLE = 0o700;

describe("threshold migrate new", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  itWithProject("writes an empty migration, typed from where it starts, without a server", async ({ project }) => {
    const result = await project.run({ args: ["migrate", "new", "add-sso"] });

    expect(result).toStrictEqual({
      err: [],
      exitCode: 0,
      out: [`Wrote ${FILE}. Run \`threshold generate\` to type it.`]
    });
    expect(await project.read(FILE)).toMatchInlineSnapshot(`
      "import { defineMigration, type MigrationRunner } from "@thresholdkit/node/migration";

      import type { Before } from "../catalog";

      export default defineMigration((t: MigrationRunner<Before<"1795600000000_add-sso">>) => t);
      "
    `);
  });

  itWithProject("writes beside the structure file of the config", async ({ project }) => {
    await project.write({ content: configOf({ structureFile: "app/grants.ts" }), file: "threshold.config.ts" });

    const result = await project.run({ args: ["migrate", "new", "add_sso"] });

    expect(result.out).toStrictEqual([
      `Wrote app/migrations/${NOW}_add_sso.ts. Run \`threshold generate\` to type it.`
    ]);
  });

  itWithProject.for(["add sso", "../add", "add.sso", "_add", "add__sso", "", "é", "a".repeat(TOO_LONG)])(
    "refuses the name %j and writes nothing",
    async (name, { project }) => {
      const result = await project.run({ args: ["migrate", "new", name] });

      expect(result).toStrictEqual({
        err: [
          "Failed (invalid_name): The name of a migration takes letters and digits, with single _ or - between them, such as `add_sso`."
        ],
        exitCode: 1,
        out: []
      });
      expect(await project.list()).toStrictEqual([]);
    }
  );

  itWithProject.for([
    {
      args: ["migrate", "new"],
      line: "Failed (missing_argument): `threshold migrate new` takes one argument, <name>."
    },
    {
      args: ["migrate", "new", "add", "sso"],
      line: "Failed (unknown_argument): `threshold migrate new` takes one argument, <name>."
    },
    {
      args: ["migrate", "old"],
      line: "Failed (unknown_command): Unknown command. `threshold migrate --help` lists the commands."
    },
    {
      args: ["migrate", "toString"],
      line: "Failed (unknown_command): Unknown command. `threshold migrate --help` lists the commands."
    },
    {
      args: ["toString"],
      line: "Failed (unknown_command): Unknown command. `threshold --help` lists the commands."
    },
    {
      args: ["migrate", "nope", "--help"],
      line: "Failed (unknown_command): Unknown command. `threshold migrate --help` lists the commands."
    },
    {
      args: ["migrate", "new", "add", "--name=key"],
      line: "Failed (unknown_option): Unknown option. `threshold --help` shows what there is."
    },
    {
      args: ["migrate", "new", "add", "--force"],
      line: "Failed (unknown_option): Unknown option. `threshold --help` shows what there is."
    }
  ])("refuses $args", async ({ args, line }, { project }) => {
    expect(await project.run({ args })).toStrictEqual({ err: [line], exitCode: 1, out: [] });
    expect(await project.list()).toStrictEqual([]);
  });

  itWithProject("lets an error that it does not expect through", async ({ project }) => {
    const broken = new Error("broken");
    const run = runThreshold({
      args: ["migrate", "new", "add-sso"],
      directory: project.path("."),
      env: {},
      write: () => {
        throw broken;
      }
    });

    await expect(run).rejects.toBe(broken);
  });

  itWithProject("says when the file cannot be written", async ({ project }) => {
    await mkdir(project.path("src/threshold/migrations"), { recursive: true });
    await chmod(project.path("src/threshold/migrations"), READ_ONLY);

    const result = await project.run({ args: ["migrate", "new", "add-sso"] });
    await chmod(project.path("src/threshold/migrations"), WRITABLE);

    expect(result.err).toStrictEqual([`Failed (write_failed): ${FILE} could not be written (EACCES).`]);
  });

  itWithProject("never writes over a migration of the same name", async ({ project }) => {
    await project.run({ args: ["migrate", "new", "add-sso"] });
    await project.write({ content: "export default edited;\n", file: FILE });

    const result = await project.run({ args: ["migrate", "new", "add-sso"] });

    expect(result).toStrictEqual({
      err: [`Failed (write_failed): ${FILE} could not be written (EEXIST).`],
      exitCode: 1,
      out: []
    });
    expect(await project.read(FILE)).toBe("export default edited;\n");
  });
});

describe("the help of threshold migrate", () => {
  itWithProject.for([["migrate"], ["migrate", "--help"]])("lists its commands for %j", async (args, { project }) => {
    const result = await project.run({ args });

    expect(result).toStrictEqual({
      err: [],
      exitCode: 0,
      out: [
        expect.stringMatching(
          /Writes the migrations of the grants \(threshold migrate\).*threshold migrate latest\|new/s
        )
      ]
    });
  });

  itWithProject("names the argument of new", async ({ project }) => {
    const result = await project.run({ args: ["migrate", "new", "--help"] });

    expect(result).toStrictEqual({
      err: [],
      exitCode: 0,
      out: [expect.stringMatching(/Writes an empty migration file \(threshold migrate new\).*NAME/s)]
    });
  });
});
