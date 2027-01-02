// `threshold migrate latest` beside the stand-in server, for what a real server cannot be made to show.
// `apps/backend` proves the rest against one.
import type { ApplyMessage } from "@thresholdkit/migration-protocol";

import { describe, expect } from "vite-plus/test";

import { configOf, type Project, itWithProject } from "./project.testUtils";

const key = "thr_secret-key";
const LEDGER = "/threshold/v1/catalog/ledger";
const APPLY = "/threshold/v1/catalog/apply";
const STREAM = { "Content-Type": "application/x-ndjson" };
const FOLDER = "src/threshold/migrations";

// A project in a temporary folder cannot import the package, so a migration is written by hand.
const migrationOf = (...grants: ReadonlyArray<string>) => {
  const ops = grants.map((grant) => ({ definition: "grant", key: grant, op: "create", spec: { type: "boolean" } }));

  return `export default { build: () => (${JSON.stringify(ops)}) };\n`;
};

const ledgerOf = (...entries: ReadonlyArray<object>) => [{ body: JSON.stringify(entries) }];

const linesOf = (...lines: ReadonlyArray<object>) => ({
  body: lines.map((line) => `${JSON.stringify(line)}\n`).join(""),
  headers: STREAM
});

type DoneMessage = Extract<ApplyMessage, { type: "done" }>;

// A different one for each version, to tell which file it was sent back with.
const CHECKSUM_LENGTH = 64;
const agreementOf = (after: number) => String(after).repeat(CHECKSUM_LENGTH);

const doneOf = (after: number, warnings: DoneMessage["warnings"] = []) =>
  ({
    after,
    agreement: agreementOf(after),
    before: null,
    report: { durationMs: 1, ops: 1 },
    status: "success",
    type: "done",
    warnings
  }) satisfies DoneMessage;

const write = async ({ files, project }: { files: Record<string, string>; project: Project }) => {
  for (const [name, content] of Object.entries(files)) {
    // One at a time, as the order does not matter and a folder is made once.
    await project.write({ content, file: `${FOLDER}/${name}.ts` });
  }
};

const twoFiles = { "1_a": migrationOf("sso", "audit"), "2_b": migrationOf("export") };

// The answer to the dry run that a real run of `twoFiles` starts with.
const checked = linesOf(doneOf(1), doneOf(2));

const runLatest = async ({ args = [], host, project }: { args?: string[]; host: string; project: Project }) =>
  project.run({ args: ["migrate", "latest", ...args], env: { THRESHOLD_HOST: host, THRESHOLD_KEY: key } });

describe("threshold migrate latest", () => {
  itWithProject(
    "checks all pending files first, then applies each in a request of its own",
    async ({ project, server }) => {
      await write({ files: twoFiles, project });
      server.routes[LEDGER] = ledgerOf();
      const warnings = [{ code: "unused_grant", message: "Nothing\nreads it.", opId: 2, params: {}, path: [] }];
      server.routes[APPLY] = [
        linesOf(doneOf(1, warnings), doneOf(2)),
        linesOf(doneOf(1, warnings)),
        linesOf(doneOf(2))
      ];

      const result = await runLatest({ host: server.host, project });

      expect(result).toStrictEqual({
        err: [],
        exitCode: 0,
        out: [
          "Applied 1_a: 2 steps, catalog version 1.",
          "Warning (unused_grant) in 1_a, step 2: Nothing reads it.",
          "Applied 2_b: 1 step, catalog version 2.",
          "Applied 2 migrations. Run `threshold generate` to update the structure."
        ]
      });
      expect(server.requests.slice(1).map(({ body }) => JSON.parse(body))).toMatchObject([
        { dryRun: true, expectedHeadVersion: null, files: [{ migration: "1_a" }, { migration: "2_b" }] },
        {
          dryRun: false,
          expectedHeadVersion: null,
          files: [{ agreement: agreementOf(1), migration: "1_a", ops: [{ id: 1 }, { id: 2 }] }]
        },
        {
          dryRun: false,
          expectedHeadVersion: 1,
          files: [{ agreement: agreementOf(2), migration: "2_b", ops: [{ path: "steps[0]" }] }]
        }
      ]);
    }
  );

  itWithProject("checks all pending files in one request of a dry run", async ({ project, server }) => {
    await write({ files: twoFiles, project });
    server.routes[LEDGER] = ledgerOf();
    server.routes[APPLY] = [linesOf(doneOf(1), doneOf(2))];

    const result = await runLatest({ args: ["--dry-run"], host: server.host, project });

    expect(result.out).toStrictEqual([
      "Would apply 1_a: 2 steps.",
      "Would apply 2_b: 1 step.",
      "Dry run: 2 migrations would apply. Nothing was changed."
    ]);
    expect(server.requests.slice(1).map(({ body }) => JSON.parse(body))).toMatchObject([
      { dryRun: true, expectedHeadVersion: null, files: [{ migration: "1_a" }, { migration: "2_b" }] }
    ]);
  });

  itWithProject("sends a real run for --dry-run=false", async ({ project, server }) => {
    await write({ files: { "1_a": migrationOf("sso") }, project });
    server.routes[LEDGER] = ledgerOf();
    server.routes[APPLY] = [linesOf(doneOf(1))];

    await runLatest({ args: ["--dry-run=false"], host: server.host, project });

    expect(server.requests.slice(1).map(({ body }) => JSON.parse(body))).toMatchObject([
      { dryRun: true },
      { dryRun: false }
    ]);
  });

  itWithProject.for([
    ["migrate", "latest", "--dryrun"],
    ["migrate", "--dry-run", "latest"]
  ])("sends nothing for the typo in %j", async (args, { project, server }) => {
    await write({ files: twoFiles, project });

    const result = await project.run({ args, env: { THRESHOLD_HOST: server.host, THRESHOLD_KEY: key } });

    expect(result).toStrictEqual({
      err: ["Failed (unknown_option): Unknown option. `threshold --help` shows what there is."],
      exitCode: 1,
      out: []
    });
    expect(server.requests).toStrictEqual([]);
  });

  itWithProject("shows what was applied above an unknown outcome", async ({ project, server }) => {
    await write({ files: twoFiles, project });
    server.routes[LEDGER] = ledgerOf();
    server.routes[APPLY] = [checked, linesOf(doneOf(1)), linesOf({ headVersion: 1, type: "ready" })];

    const result = await runLatest({ host: server.host, project });

    expect(result).toStrictEqual({
      err: [
        "Outcome unknown (outcome_unknown): whether 2_b is applied is not known. The answer of the server ended without a result. Run `threshold migrate latest` again: it reads from the server what is applied."
      ],
      exitCode: 1,
      out: ["Applied 1_a: 2 steps, catalog version 1."]
    });
  });

  itWithProject("says to run again when another runner applied in between", async ({ project, server }) => {
    await write({ files: twoFiles, project });
    server.routes[LEDGER] = ledgerOf();
    server.routes[APPLY] = [
      checked,
      linesOf({ code: "already_applied", detail: "Migration 1_a is already applied", type: "error" })
    ];

    const result = await runLatest({ host: server.host, project });

    expect(result.err).toStrictEqual([
      "Failed (already_applied): 1_a: Migration 1_a is already applied. Not applied. The catalog changed during this run: run the command again."
    ]);
  });

  itWithProject.for([
    {
      answer: {
        code: "step_mismatch",
        detail: "The migration 1_a, or the catalog before it, is not what was agreed on",
        type: "error"
      },
      line: "Failed (step_mismatch): 1_a: The migration 1_a, or the catalog before it, is not what was agreed on. Not applied. The catalog changed during this run: run the command again.",
      name: "no step"
    },
    {
      answer: { code: "step_mismatch", detail: "Step 1 does not match its hash", id: 1, type: "error" },
      line: "Failed (step_mismatch): 1_a, step 1: Step 1 does not match its hash. Not applied.",
      name: "a step"
    }
  ])("says to run again after step_mismatch only with $name", async ({ answer, line }, { project, server }) => {
    await write({ files: twoFiles, project });
    server.routes[LEDGER] = ledgerOf();
    server.routes[APPLY] = [checked, linesOf(answer)];

    const result = await runLatest({ host: server.host, project });

    expect(result.err).toStrictEqual([line]);
  });

  itWithProject("executes nothing when the check agrees to too few files", async ({ project, server }) => {
    await write({ files: twoFiles, project });
    server.routes[LEDGER] = ledgerOf();
    const { agreement: _agreement, ...unagreed } = doneOf(2);
    server.routes[APPLY] = [linesOf(doneOf(1), unagreed)];

    const result = await runLatest({ host: server.host, project });

    expect(result).toStrictEqual({
      err: [
        "Failed (invalid_response): The server did not agree to every file. Upgrade it and this package together. Nothing was applied."
      ],
      exitCode: 1,
      out: []
    });
    expect(server.requests.map(({ url }) => url)).toStrictEqual([LEDGER, APPLY]);
  });

  itWithProject("shows what was applied above a file refused after the check", async ({ project, server }) => {
    await write({ files: twoFiles, project });
    server.routes[LEDGER] = ledgerOf();
    server.routes[APPLY] = [
      checked,
      linesOf(doneOf(1)),
      linesOf({ code: "already_exists", detail: '"export" already exists.', id: 1, type: "error" })
    ];

    const result = await runLatest({ host: server.host, project });

    expect(result).toStrictEqual({
      err: ['Failed (already_exists): 2_b, step 1: "export" already exists. Not applied.'],
      exitCode: 1,
      out: ["Applied 1_a: 2 steps, catalog version 1."]
    });
  });

  itWithProject.for([
    {
      answer: linesOf(doneOf(1), { code: "already_exists", detail: '"sso" already exists.', id: 1, type: "error" }),
      line: 'Failed (already_exists): 2_b, step 1: "sso" already exists. Nothing was applied.',
      name: "refused"
    },
    {
      answer: linesOf({ headVersion: null, type: "ready" }),
      line: "Failed (invalid_response): 1_a: The answer of the server ended without a result. Nothing was applied.",
      name: "cut off"
    }
  ])("executes nothing when the check is $name", async ({ answer, line }, { project, server }) => {
    await write({ files: twoFiles, project });
    server.routes[LEDGER] = ledgerOf();
    server.routes[APPLY] = [answer];

    const result = await runLatest({ host: server.host, project });

    expect(result).toStrictEqual({ err: [line], exitCode: 1, out: [] });
    expect(server.requests.slice(1).map(({ body }) => JSON.parse(body))).toMatchObject([{ dryRun: true }]);
  });

  itWithProject("names the file at which a dry run is refused", async ({ project, server }) => {
    await write({ files: twoFiles, project });
    server.routes[LEDGER] = ledgerOf();
    server.routes[APPLY] = [
      linesOf(doneOf(1), { code: "already_exists", detail: '"sso" already exists.', id: 1, type: "error" })
    ];

    const result = await runLatest({ args: ["--dry-run"], host: server.host, project });

    expect(result).toStrictEqual({
      err: ['Failed (already_exists): 2_b, step 1: "sso" already exists. Not applied.'],
      exitCode: 1,
      out: ["Would apply 1_a: 2 steps."]
    });
  });

  // The server answers the check of all files with 413, before it reads any of them.
  const tooLarge = {
    body: JSON.stringify({
      code: "body_too_large",
      message: "The body of the request is too large.",
      requestId: "req_1"
    }),
    status: 413
  };
  const sumTooLarge =
    "Failed (body_too_large): The 2 pending migrations are together larger than the server takes in one request. Nothing was applied. Move the later files out of the folder, apply the rest, then put them back and run the command again. Request id: req_1.";

  itWithProject.for([
    { args: [], files: twoFiles, line: sumTooLarge, name: "a real run of two files" },
    { args: ["--dry-run"], files: twoFiles, line: sumTooLarge, name: "a dry run of two files" },
    {
      args: [],
      files: { "1_a": migrationOf("sso") },
      line: "Failed (body_too_large): 1_a: The body of the request is too large. Nothing was applied. Request id: req_1.",
      name: "a real run of one file"
    },
    {
      args: ["--dry-run"],
      files: { "1_a": migrationOf("sso") },
      line: "Failed (body_too_large): 1_a: The body of the request is too large. Not applied. Request id: req_1.",
      name: "a dry run of one file"
    }
  ])("refuses $name as too large, and sends no execution", async ({ args, files, line }, { project, server }) => {
    await write({ files, project });
    server.routes[LEDGER] = ledgerOf();
    server.routes[APPLY] = [tooLarge];

    const result = await runLatest({ args, host: server.host, project });

    expect(result).toStrictEqual({ err: [line], exitCode: 1, out: [] });
    expect(server.requests.slice(1).map(({ body }) => JSON.parse(body))).toMatchObject([{ dryRun: true }]);
  });

  itWithProject("sends no file when a later one is broken", async ({ project, server }) => {
    await write({ files: { ...twoFiles, "3_c": "export default {};\n" }, project });
    server.routes[LEDGER] = ledgerOf();

    const result = await runLatest({ host: server.host, project });

    expect(result.err).toStrictEqual([
      "Failed (invalid_migration): The migration 3_c could not be loaded: it does not export one: write `export default defineMigration(...)`."
    ]);
    expect(server.requests.map(({ url }) => url)).toStrictEqual([LEDGER]);
  });

  itWithProject.for([
    {
      answer: { body: JSON.stringify({ code: "forbidden", message: `Not\nfor ${key}.` }), status: 403 },
      line: "Failed (forbidden): 1_a: Not for [key]. Nothing was applied.",
      name: "a refusal"
    },
    {
      answer: linesOf({ code: key, detail: key, type: "error" }),
      line: "Failed ([key]): 1_a: [key]. Nothing was applied.",
      name: "a refusal in the stream"
    }
  ])("keeps the key out of $name", async ({ answer, line }, { project, server }) => {
    await write({ files: { "1_a": migrationOf("sso") }, project });
    server.routes[LEDGER] = ledgerOf();
    server.routes[APPLY] = [answer];

    const result = await runLatest({ host: server.host, project });

    expect(result.err).toStrictEqual([line]);
  });

  itWithProject("keeps the key out of the error of a migration file", async ({ project, server }) => {
    await write({ files: { "1_a": `throw new Error("no ${key}");\n` }, project });
    server.routes[LEDGER] = ledgerOf();

    const result = await runLatest({ host: server.host, project });

    expect(result.err).toStrictEqual(["Failed (invalid_migration): The migration 1_a could not be loaded: no [key]"]);
  });

  // The file appends to itself while it loads, as an editor can between the hash and the import.
  itWithProject("sends no file that changed while it was read", async ({ project, server }) => {
    const edit =
      'import { appendFileSync } from "node:fs";\nappendFileSync(new URL(import.meta.url), "// edited\\n");\n';
    await write({ files: { "1_a": `${edit}${migrationOf("sso")}` }, project });
    server.routes[LEDGER] = ledgerOf();

    const result = await runLatest({ host: server.host, project });

    expect(result.err).toStrictEqual([
      "Failed (invalid_migration): The migration 1_a could not be loaded: it changed while the command read it: run the command again."
    ]);
    expect(server.requests.map(({ url }) => url)).toStrictEqual([LEDGER]);
  });

  itWithProject.for([{ args: ["generate"] }, { args: ["migrate", "latest"] }])(
    "says that an empty key of the config is not a key, for $args",
    async ({ args }, { project, server }) => {
      await project.write({ content: configOf({ key: "" }), file: "threshold.config.ts" });

      const result = await project.run({ args, env: { THRESHOLD_HOST: server.host } });

      expect(result.err).toStrictEqual([
        "Failed (invalid_setting): The setting `key` is not an API key: it is empty, or has a space, a comma or another sign."
      ]);
      expect(server.requests).toStrictEqual([]);
    }
  );

  itWithProject("has nothing to do without files", async ({ project, server }) => {
    server.routes[LEDGER] = ledgerOf();

    const result = await runLatest({ host: server.host, project });

    expect(result.out).toStrictEqual([`Nothing to apply: ${FOLDER} has no migrations.`]);
  });

  itWithProject("refuses a ledger that it cannot read", async ({ project, server }) => {
    server.routes[LEDGER] = [{ body: "{}" }];

    const result = await runLatest({ host: server.host, project });

    expect(result.err).toStrictEqual([
      "Failed (invalid_response): The answer with status 200 is not one of a Threshold server. Check the setting `host`."
    ]);
  });

  itWithProject("describes --dry-run in its help", async ({ project }) => {
    const result = await project.run({ args: ["migrate", "latest", "--help"] });

    expect(result.out).toMatchInlineSnapshot(`
      [
        "Applies the pending migration files (threshold migrate latest)

      USAGE threshold migrate latest [OPTIONS] 

      OPTIONS

        --dry-run    Checks the pending migrations on the server, and changes nothing
      ",
      ]
    `);
  });
});
