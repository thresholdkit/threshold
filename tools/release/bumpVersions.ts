import { writeFileSync } from "node:fs";

import { type RawManifest, packageManifestPaths, readManifest, rootManifestPath, toManifest } from "./manifests.ts";
import { isSemver, nextPatch, setVersions } from "./versions.ts";

type ManifestEntry = { path: string; raw: RawManifest };
type VersionedEntry = ManifestEntry & { version: string };

const patchFlag = "--patch";
const argvIndex = 2;
const jsonIndent = 2;

const writeManifest = ({ path, raw, version }: VersionedEntry) =>
  writeFileSync(path, `${JSON.stringify({ ...raw, version }, null, jsonIndent)}\n`);

const main = () => {
  const rootRaw = readManifest(rootManifestPath);
  const requested = process.argv.at(argvIndex);
  const version = requested === patchFlag ? nextPatch(rootRaw.version) : requested;

  if (version === undefined || !isSemver(version)) {
    console.error("usage: vp run release:bump <MAJOR.MINOR.PATCH[-prerelease]> | --patch");
    process.exitCode = 1;
    return;
  }

  const entries = packageManifestPaths().map((path) => ({ path, raw: readManifest(path) }));
  const bumped = setVersions({ manifests: entries.map(({ raw }) => toManifest(raw)), version });

  entries.forEach((entry, index) => {
    const next = bumped[index];
    if (next !== undefined && next.version !== entry.raw.version) {
      writeManifest({ ...entry, version: next.version });
    }
  });

  // The root is private, so setVersions leaves it alone; lockstep still requires its version to match.
  writeManifest({ path: rootManifestPath, raw: rootRaw, version });
  console.log(`release version ${version}`);
};

main();
