import { chmod, mkdir, stat, utimes } from "node:fs/promises";
import { describe, expect } from "vite-plus/test";

import { catalogOf } from "../catalog/catalogServer.testUtils";
import { configOf, itWithProject, STRUCTURE_FILE } from "./project.testUtils";

const key = "thr_secret-key";
const OLD = "// the old structure\n";
const ONE_GRANT =
  'export const structure = {\n  grants: {\n    sso: { type: "boolean" }\n  },\n  version: 1\n} as const;\n';
const READ_ONLY = 0o500;
const WRITABLE = 0o700;

const environmentOf = (host: string) => ({ THRESHOLD_HOST: host, THRESHOLD_KEY: key });

describe("threshold generate", () => {
  // The snapshot is a committed module, so the linter and the type checker read what the command writes.
  itWithProject("writes the structure of the server's grants", async ({ project, server }) => {
    server.answer = catalogOf({
      "history-days": { max: 365, min: 1, type: "number", valueType: "integer" },
      models: { options: ["gpt", "claude"], type: "enumSet" },
      sso: { type: "boolean" },
      storage: { max: null, min: 0.5, type: "number", valueType: "decimal" },
      tier: { options: ["standard", "priority"], type: "enum" }
    });

    const result = await project.run({ env: environmentOf(server.host) });

    expect(result).toMatchInlineSnapshot(`
      {
        "err": [],
        "exitCode": 0,
        "out": [
          "Wrote src/threshold/structure.ts: catalog version 1, 5 grants.",
        ],
      }
    `);
    const written = await project.read(STRUCTURE_FILE);
    await expect(written).toMatchFileSnapshot("generatedStructure.testUtils.ts");
    expect(server.requests[0]?.headers).toMatchObject({ authorization: `Bearer ${key}` });
  });

  itWithProject("leaves a file that is up to date, and its time, alone", async ({ project, server }) => {
    server.answer = catalogOf({ sso: { type: "boolean" } });
    await project.run({ env: environmentOf(server.host) });
    const past = new Date("2020-01-01T00:00:00Z");
    await utimes(project.path(STRUCTURE_FILE), past, past);

    const result = await project.run({ env: environmentOf(server.host) });

    expect(result.out).toMatchInlineSnapshot(`
      [
        "src/threshold/structure.ts is up to date: catalog version 1, 1 grant.",
      ]
    `);
    const { mtime } = await stat(project.path(STRUCTURE_FILE));
    expect(mtime).toStrictEqual(past);
  });

  itWithProject("replaces a file that differs", async ({ project, server }) => {
    server.answer = catalogOf({ sso: { type: "boolean" } });
    await project.write({ content: OLD, file: STRUCTURE_FILE });

    await project.run({ env: environmentOf(server.host) });

    expect(await project.read(STRUCTURE_FILE)).toBe(ONE_GRANT);
  });

  itWithProject("fills what the config leaves out from the environment", async ({ project, server }) => {
    server.answer = catalogOf({ sso: { type: "boolean" } });
    await project.write({ content: configOf({ host: server.host }), file: "threshold.config.ts" });

    const result = await project.run({ env: { THRESHOLD_KEY: key, THRESHOLD_TARGET: "instance:main" } });

    expect(result.exitCode).toBe(0);
    expect(server.requests[0]?.headers).toMatchObject({
      authorization: `Bearer ${key}`,
      "threshold-target": "instance:main"
    });
  });

  itWithProject("takes the config over the environment", async ({ project, server }) => {
    server.answer = catalogOf({});
    await project.write({
      content: configOf({ host: server.host, key, target: "instance:config" }),
      file: "threshold.config.ts"
    });

    const result = await project.run({
      env: { THRESHOLD_HOST: "http://127.0.0.1:1", THRESHOLD_KEY: "other", THRESHOLD_TARGET: "instance:env" }
    });

    expect(result.exitCode).toBe(0);
    expect(server.requests[0]?.headers).toMatchObject({
      authorization: `Bearer ${key}`,
      "threshold-target": "instance:config"
    });
  });

  itWithProject("writes where structureFile says, from the directory of the config", async ({ project, server }) => {
    server.answer = catalogOf({ sso: { type: "boolean" } });
    await project.write({ content: configOf({ structureFile: "app/grants.ts" }), file: "threshold.config.ts" });

    const result = await project.run({ env: environmentOf(server.host) });

    expect(result.out).toMatchInlineSnapshot(`
      [
        "Wrote app/grants.ts: catalog version 1, 1 grant.",
      ]
    `);
    expect(await project.read("app/grants.ts")).toBe(ONE_GRANT);
  });

  itWithProject("does not print the key as part of the file name", async ({ project, server }) => {
    server.answer = catalogOf({ sso: { type: "boolean" } });
    await project.write({ content: configOf({ structureFile: `${key}.ts` }), file: "threshold.config.ts" });

    const result = await project.run({ env: environmentOf(server.host) });

    expect(result.out).toStrictEqual(["Wrote [key].ts: catalog version 1, 1 grant."]);
  });

  type Case = {
    name: string;
    line: string | RegExp;
    args?: string[];
    answer?: { body: string; headers?: Record<string, string>; status?: number };
    config?: string;
    // Without it, the server and the key are in the environment.
    env?: Record<string, string>;
  };

  const missing = (setting: string, variable: string) =>
    `The setting \`${setting}\` is missing: set \`${setting}\` in threshold.config.ts or ${variable} in the environment.`;

  const failures = [
    {
      answer: { body: `no ${key}`, status: 502 },
      line: "Failed (invalid_response): The answer with status 502 is not one of a Threshold server. Check the setting `host`.",
      name: "an unreadable answer"
    },
    {
      answer: {
        body: JSON.stringify({ code: "forbidden", message: `Not for\n${key}.`, requestId: "request-1" }),
        status: 403
      },
      line: "Failed (forbidden): Not for [key]. Request id: request-1.",
      name: "a refusal"
    },
    {
      answer: {
        body: JSON.stringify({ grants: { [key]: { type: "text" }, sso: { type: "boolean" } }, version: 1 }),
        headers: { "Threshold-Request-Id": "request-2" }
      },
      line: 'Failed (unreadable_grant): This version cannot read every grant: "[key]". Update @thresholdkit/node. Request id: request-2.',
      name: "a grant of an unknown kind"
    },
    {
      answer: catalogOf({ tier: { options: [key], type: "enum" } }),
      line: `Failed (invalid_response): The catalog of the server quotes the key, so ${STRUCTURE_FILE} is not written.`,
      name: "a catalog that quotes the key"
    },
    {
      env: { THRESHOLD_KEY: key },
      line: `Failed (missing_setting): ${missing("host", "THRESHOLD_HOST")}`,
      name: "no host"
    },
    {
      env: { THRESHOLD_HOST: "http://127.0.0.1:1" },
      line: `Failed (missing_setting): ${missing("key", "THRESHOLD_KEY")}`,
      name: "no key"
    },
    {
      env: {},
      line: `Failed (missing_setting): ${missing("host", "THRESHOLD_HOST")} ${missing("key", "THRESHOLD_KEY")}`,
      name: "neither host nor key"
    },
    {
      env: { THRESHOLD_HOST: key, THRESHOLD_KEY: key },
      line: "Failed (invalid_setting): The setting `host` is not an http or https URL without credentials, a query or a hash.",
      name: "a host that is the key"
    },
    {
      config: configOf({ secretKey: key }),
      line: 'Failed (invalid_config): threshold.config.ts has unknown settings: "secretKey".',
      name: "an unknown setting"
    },
    {
      config: configOf({ key: [key] }),
      line: "Failed (invalid_config): threshold.config.ts has a wrong value for the setting `key`: it takes a text that is not empty.",
      name: "a setting of the wrong type"
    },
    {
      config: "export const config = {};\n",
      line: "Failed (invalid_config): threshold.config.ts does not export a config: write `export default defineConfig({ ... })`.",
      name: "a config without a default export"
    },
    {
      config: `throw new Error("no such key ${key}");\n`,
      line: "Failed (invalid_config): threshold.config.ts could not be loaded (Error). The error is not printed, as it can hold the key: `node threshold.config.ts` shows it.",
      name: "a config that throws"
    },
    {
      args: [key],
      line: "Failed (unknown_command): Unknown command. `threshold --help` lists the commands.",
      name: "an unknown command"
    },
    {
      args: ["generate", `--key=${key}`],
      line: "Failed (unknown_option): Unknown option. `threshold --help` shows what there is.",
      name: "an unknown option"
    },
    {
      args: ["generate", `--${key}`],
      line: "Failed (unknown_option): Unknown option. `threshold --help` shows what there is.",
      name: "the key as an option"
    },
    {
      args: ["generate", key],
      line: "Failed (unknown_argument): `threshold generate` takes no arguments.",
      name: "an argument of a command"
    }
  ] as const satisfies Case[];

  itWithProject.for<Case>(failures)(
    "fails in one line, without the key, and keeps the old file: $name",
    async ({ answer, args, config, env, line }, { project, server }) => {
      server.answer = answer ?? catalogOf({ sso: { type: "boolean" } });
      await project.write({ content: OLD, file: STRUCTURE_FILE });

      if (config !== undefined) {
        await project.write({ content: config, file: "threshold.config.ts" });
      }

      const before = await project.list();
      const result = await project.run({ args, env: env ?? environmentOf(server.host) });

      expect(result).toStrictEqual({ err: [line], exitCode: 1, out: [] });
      expect(result.err.join("\n")).not.toContain(key);
      expect(await project.read(STRUCTURE_FILE)).toBe(OLD);
      expect(await project.list()).toStrictEqual(before);
    }
  );

  itWithProject("keeps the old file when it cannot write beside it", async ({ project, server }) => {
    server.answer = catalogOf({ sso: { type: "boolean" } });
    await project.write({ content: OLD, file: STRUCTURE_FILE });
    const before = await project.list();
    await chmod(project.path("src/threshold"), READ_ONLY);

    const result = await project.run({ env: environmentOf(server.host) });
    await chmod(project.path("src/threshold"), WRITABLE);

    expect(result.err).toMatchInlineSnapshot(`
      [
        "Failed (write_failed): src/threshold/structure.ts could not be written (EACCES).",
      ]
    `);
    expect(await project.read(STRUCTURE_FILE)).toBe(OLD);
    expect(await project.list()).toStrictEqual(before);
  });

  itWithProject("leaves no temporary file when the move over the file fails", async ({ project, server }) => {
    server.answer = catalogOf({ sso: { type: "boolean" } });
    await mkdir(project.path(STRUCTURE_FILE), { recursive: true });
    const before = await project.list();

    const result = await project.run({ env: environmentOf(server.host) });

    expect(result.err).toMatchInlineSnapshot(`
      [
        "Failed (write_failed): src/threshold/structure.ts could not be written (EISDIR).",
      ]
    `);
    expect(await project.list()).toStrictEqual(before);
  });
});

describe("threshold help", () => {
  itWithProject.for([{ args: [] }, { args: ["--help"] }, { args: ["-h"] }])(
    "prints the commands for $args",
    async ({ args }, { project }) => {
      const result = await project.run({ args });

      expect(result).toMatchInlineSnapshot(`
        {
          "err": [],
          "exitCode": 0,
          "out": [
            "The command of the Threshold SDK. The server and the API key come from threshold.config.ts, else from THRESHOLD_HOST and THRESHOLD_KEY. (threshold)

        USAGE threshold generate|migrate

        COMMANDS

          generate    Writes the structure of the server's grants
           migrate    Writes the migrations of the grants        

        Use threshold <command> --help for more information about a command.",
          ],
        }
      `);
    }
  );

  itWithProject("prints the help of generate", async ({ project }) => {
    const result = await project.run({ args: ["generate", "--help"] });

    expect(result).toMatchInlineSnapshot(`
      {
        "err": [],
        "exitCode": 0,
        "out": [
          "Writes the structure of the server's grants (threshold generate)

      USAGE threshold generate 
      ",
        ],
      }
    `);
  });
});
