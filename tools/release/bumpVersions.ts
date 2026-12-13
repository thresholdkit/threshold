import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { type Manifest, isSemver, nextPatch, setVersions } from "./versions.ts";

type RawManifest = Record<string, unknown> & { name: string; version: string; private?: boolean };
type ManifestEntry = { path: string; raw: RawManifest };

const rootManifestPath = "package.json";
const packagesDir = "packages";
const manifestFile = "package.json";
const patchFlag = "--patch";
const argvIndex = 2;
const jsonIndent = 2;

const readManifest = (path: string): RawManifest => JSON.parse(readFileSync(path, "utf8"));

const writeManifest = ({ path, raw }: ManifestEntry, version: string) =>
  writeFileSync(path, `${JSON.stringify({ ...raw, version }, null, jsonIndent)}\n`);

const toManifest = (raw: RawManifest): Manifest => ({
  name: raw.name,
  private: raw.private === true,
  version: raw.version
});

const packageManifestPaths = (): readonly string[] =>
  readdirSync(packagesDir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? [join(packagesDir, entry.name, manifestFile)] : []
  );

const main = () => {
  const rootRaw = readManifest(rootManifestPath);
  const requested = process.argv.at(argvIndex);
  const version = requested === patchFlag ? nextPatch(rootRaw.version) : requested;

  if (version === undefined || !isSemver(version)) {
    console.error("usage: pnpm release:bump <MAJOR.MINOR.PATCH[-prerelease]> | --patch");
    process.exitCode = 1;
    return;
  }

  const entries = packageManifestPaths().map((path) => ({ path, raw: readManifest(path) }));
  const bumped = setVersions({ manifests: entries.map(({ raw }) => toManifest(raw)), version });

  entries.forEach((entry, index) => {
    const next = bumped[index];
    if (next !== undefined && next.version !== entry.raw.version) {
      writeManifest(entry, next.version);
    }
  });

  // The root is private, so setVersions leaves it alone; lockstep still requires its version to match.
  writeManifest({ path: rootManifestPath, raw: rootRaw }, version);
  console.log(`release version ${version}`);
};

main();
