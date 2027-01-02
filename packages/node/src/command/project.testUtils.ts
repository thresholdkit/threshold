// An app's directory beside the stand-in server, and the command run in it.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { itWithCatalogServer } from "../catalog/catalogServer.testUtils";
import { runThreshold } from "./runThreshold";

export const STRUCTURE_FILE = "src/threshold/structure.ts";

const startProject = (directory: string) => {
  const path = (file: string) => join(directory, file);

  return {
    // Every file and folder, to tell that a run left nothing behind.
    list: async () => {
      const entries = await readdir(directory, { recursive: true });

      return entries.toSorted();
    },
    path,
    read: async (file: string) => readFile(path(file), "utf8"),
    run: async ({
      args = ["generate"],
      env = {}
    }: { args?: string[]; env?: Record<string, string | undefined> } = {}) => {
      const out: string[] = [];
      const err: string[] = [];
      const exitCode = await runThreshold({
        args,
        directory,
        env,
        write: ({ isError, line }) => (isError ? err : out).push(line)
      });

      return { err, exitCode, out };
    },
    write: async ({ content, file }: { content: string; file: string }) => {
      await mkdir(dirname(path(file)), { recursive: true });
      await writeFile(path(file), content);
    }
  };
};

export type Project = ReturnType<typeof startProject>;

export const configOf = (config: object) => `export default ${JSON.stringify(config)};\n`;

export const itWithProject = itWithCatalogServer.extend<{ project: Project }>({
  project: async ({ onTestFinished }, use) => {
    const directory = await mkdtemp(join(tmpdir(), "threshold-"));
    onTestFinished(async () => rm(directory, { force: true, recursive: true }));

    await use(startProject(directory));
  }
});
