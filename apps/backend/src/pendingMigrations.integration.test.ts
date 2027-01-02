// Typed migrations against the instance served over a socket on PostgreSQL, in a project that imports the package as
// an app does: what `migrate latest` applies and `generate` then writes is what the client reads.
import { accessPermissions } from "@thresholdkit/gateway";
import { createThreshold, type Structure } from "@thresholdkit/node";
import { runThreshold } from "@thresholdkit/node/testing";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect } from "vite-plus/test";

import { itWithServer } from "./served.testUtils";

const FOLDER = "src/threshold";
const PENDING_PROJECT = fileURLToPath(new URL("testing/pendingProject", import.meta.url));

// Applied before the others are written, so not a file of `pendingProject`: its typing would refuse it there.
const first = `import { defineMigration, type MigrationRunner } from "@thresholdkit/node/migration";

import type { Before } from "../catalog";

export default defineMigration((t: MigrationRunner<Before<"1_create_login">>) =>
  t.step((t) => t.grants.create("login", { type: "boolean" }))
);
`;

// A folder of an app, with the package in its dependencies.
const startProject = async (directory: string) => {
  const dependencies = join(directory, "node_modules/@thresholdkit");
  const manifest = createRequire(import.meta.url).resolve("@thresholdkit/node/package.json");
  await mkdir(dependencies, { recursive: true });
  await symlink(dirname(manifest), join(dependencies, "node"));
  await mkdir(join(directory, FOLDER, "migrations"), { recursive: true });

  const path = (file: string) => join(directory, FOLDER, file);

  return {
    path,
    read: async (file: string) => readFile(path(file), "utf8"),
    run: async ({ args, host, key }: { args: ReadonlyArray<string>; host: string; key: string }) => {
      const out: string[] = [];
      const err: string[] = [];
      const exitCode = await runThreshold({
        args,
        directory,
        env: { THRESHOLD_HOST: host, THRESHOLD_KEY: key },
        write: ({ isError, line }) => (isError ? err : out).push(line)
      });

      return { err, exitCode, out };
    }
  };
};

const itWithProject = itWithServer.extend<{ project: Awaited<ReturnType<typeof startProject>> }>({
  project: async ({ onTestFinished }, use) => {
    const directory = await mkdtemp(join(tmpdir(), "app-"));
    onTestFinished(async () => rm(directory, { force: true, recursive: true }));

    await use(await startProject(directory));
  }
});

describe("typed migrations against a server", () => {
  itWithProject("types the pending files, and gives the client what was migrated", async ({ project, served }) => {
    const { api, host, viewerKey } = served;
    const roleId = await api.createRole({
      name: "deployer",
      permissions: [accessPermissions.catalogRead, accessPermissions.catalogMigrate]
    });
    const { key } = await api.createKey(roleId);
    const migrate = async () => project.run({ args: ["migrate", "latest"], host, key });
    const generate = async () => project.run({ args: ["generate"], host, key: viewerKey });

    await writeFile(project.path("migrations/1_create_login.ts"), first);
    expect(await migrate()).toMatchObject({ err: [], exitCode: 0 });

    await cp(join(PENDING_PROJECT, "migrations"), project.path("migrations"), { recursive: true });

    expect(await generate()).toStrictEqual({
      err: [],
      exitCode: 0,
      out: [
        "Wrote src/threshold/structure.ts: catalog version 1, 1 grant.",
        "Wrote src/threshold/catalog.ts and tsconfig.json: 2 pending migrations."
      ]
    });
    // A committed module, so `vp check` compiles the pending files against what the command writes.
    await expect(await project.read("catalog.ts")).toMatchFileSnapshot("testing/pendingProject/catalog.ts");

    expect(await migrate()).toStrictEqual({
      err: [],
      exitCode: 0,
      out: [
        "Applied 2_rename_login: 2 steps, catalog version 2.",
        "Applied 3_rename_history: 1 step, catalog version 3.",
        "Applied 2 migrations. Run `threshold generate` to update the structure."
      ]
    });
    expect(await generate()).toMatchObject({ err: [], exitCode: 0 });

    const { structure }: { structure: Structure } = await import(
      /* @vite-ignore */ pathToFileURL(project.path("structure.ts")).href
    );
    const th = createThreshold({ host, key: viewerKey, structure });
    const retention = { key: "retention-days", max: 90, min: null, type: "number", valueType: "integer" };

    expect(await th.grants()).toStrictEqual([retention, { key: "sso", type: "boolean" }]);
    expect(await th.grant("sso").definition()).toStrictEqual({ key: "sso", type: "boolean" });
  });
});
