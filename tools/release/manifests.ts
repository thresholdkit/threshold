import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { type Manifest } from "./versions.ts";

export type RawManifest = Record<string, unknown> & { name: string; version: string; private?: boolean };

export const rootManifestPath = "package.json";
const packagesDir = "packages";
const manifestFile = "package.json";

export const readJson = <Value>(path: string): Value => JSON.parse(readFileSync(path, "utf8"));

export const readManifest = (path: string): RawManifest => readJson<RawManifest>(path);

export const toManifest = (raw: RawManifest): Manifest => ({
  name: raw.name,
  private: raw.private === true,
  version: raw.version
});

export const packageManifestPaths = (): readonly string[] =>
  readdirSync(packagesDir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? [join(packagesDir, entry.name, manifestFile)] : []
  );
