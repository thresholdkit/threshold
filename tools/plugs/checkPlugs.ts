import type { Nullable } from "@thresholdkit/shared-utilities/types";

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { type PlugEntry, type PlugFile, findPlugViolations } from "./findPlugViolations";

const plugSuffixes = [".plug.ts", ".plug.sql"] as const;
const skippedDirs = new Set(["node_modules", "dist", ".git"]);
const tagRefType = "tag";
const noViolations = 0;

const isPlugPath = (path: string): boolean => plugSuffixes.some((suffix) => path.endsWith(suffix));

const plugPaths = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);

    if (entry.isDirectory()) {
      return skippedDirs.has(entry.name) ? [] : plugPaths(path);
    }
    return entry.isFile() && isPlugPath(path) ? [path] : [];
  });

const toPlugFile = (path: string): PlugFile => ({
  firstLine: readFileSync(path, "utf8").split(/\r?\n/)[0] ?? "",
  path
});

const readInventory = (): readonly PlugEntry[] => JSON.parse(readFileSync("plugs.json", "utf8"));

const releaseTag = (): Nullable<string> =>
  process.env.GITHUB_REF_TYPE === tagRefType ? (process.env.GITHUB_REF_NAME ?? null) : null;

const files = plugPaths(".").map(toPlugFile);
const violations = findPlugViolations({ files, inventory: readInventory(), releaseTag: releaseTag() });

for (const violation of violations) {
  console.error(`${violation.code} ${violation.path}`);
}

if (violations.length > noViolations) {
  process.exitCode = 1;
}
