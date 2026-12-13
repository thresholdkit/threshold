import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { type Manifest, findReleaseViolations } from "./versions.ts";

type RawManifest = Record<string, unknown> & { name: string; version: string; private?: boolean };

const rootManifestPath = "package.json";
const packagesDir = "packages";
const manifestFile = "package.json";
const plugInventoryPath = "plugs.json";
const tagFlag = "--tag";
const mainRef = "origin/main";
const npmNotFoundCode = "E404";
const successStatus = 0;
const noViolations = 0;
const outputKey = "dist_tag";

const readJson = <Value>(path: string): Value => JSON.parse(readFileSync(path, "utf8"));

const toManifest = (raw: RawManifest): Manifest => ({
  name: raw.name,
  private: raw.private === true,
  version: raw.version
});

const packageManifestPaths = (): readonly string[] =>
  readdirSync(packagesDir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? [join(packagesDir, entry.name, manifestFile)] : []
  );

const isOnMain = (): boolean =>
  spawnSync("git", ["merge-base", "--is-ancestor", "HEAD", mainRef], { stdio: "ignore" }).status === successStatus;

// `npm view` exits non-zero with E404 for a name that was never published; any other failure stops the check.
const isPublished = (name: string): boolean => {
  const result = spawnSync("npm", ["view", name, "name"], { encoding: "utf8" });

  if (result.status === successStatus) {
    return true;
  }
  if (result.stderr.includes(npmNotFoundCode)) {
    return false;
  }
  throw new Error(`npm view ${name} failed: ${result.stderr}`);
};

const readTag = (): string | undefined => {
  const index = process.argv.indexOf(tagFlag);
  return index === -1 ? undefined : process.argv[index + 1];
};

const main = () => {
  const tag = readTag();

  if (tag === undefined) {
    console.error("usage: pnpm release:verify --tag <vMAJOR.MINOR.PATCH[-prerelease]>");
    process.exitCode = 1;
    return;
  }

  const rootManifests = [readJson<RawManifest>(rootManifestPath)];
  const packageManifests = packageManifestPaths().map((path) => readJson<RawManifest>(path));
  const manifests = [...rootManifests, ...packageManifests].map(toManifest);
  const publishedNames = new Set(
    manifests.flatMap((manifest) => (!manifest.private && isPublished(manifest.name) ? [manifest.name] : []))
  );
  const plugCount = readJson<readonly unknown[]>(plugInventoryPath).length;

  const { violations, distTag } = findReleaseViolations({
    manifests,
    onMain: isOnMain(),
    plugCount,
    publishedNames,
    tag
  });

  for (const violation of violations) {
    console.error(`${violation.code} ${violation.packageName ?? tag}`);
  }

  const githubOutput = process.env.GITHUB_OUTPUT;
  if (githubOutput !== undefined) {
    appendFileSync(githubOutput, `${outputKey}=${distTag}\n`);
  }

  if (violations.length > noViolations) {
    process.exitCode = 1;
  }
};

main();
