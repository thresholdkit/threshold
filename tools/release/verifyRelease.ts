import { spawnSync } from "node:child_process";

import { packageManifestPaths, readManifest, rootManifestPath, toManifest } from "./manifests";
import { findBlockingViolations, findReleaseViolations, releaseManifests, resolveReleaseTag } from "./versions";

const argsStart = 2;
const mainRef = "origin/main";
const npmNotFoundCode = "E404";
const successStatus = 0;
const noViolations = 0;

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

const main = () => {
  const args = process.argv.slice(argsStart);
  const rootManifest = readManifest(rootManifestPath);
  const tag = resolveReleaseTag({
    args,
    rootVersion: rootManifest.version
  });
  const manifests = releaseManifests({
    packages: packageManifestPaths().map((path) => toManifest(readManifest(path))),
    root: toManifest(rootManifest)
  });
  const publishedNames = new Set(
    manifests.flatMap((manifest) => (!manifest.private && isPublished(manifest.name) ? [manifest.name] : []))
  );

  const violations = findReleaseViolations({
    manifests,
    onMain: isOnMain(),
    publishedNames,
    tag
  });

  for (const violation of violations) {
    console.error(`${violation.code} ${violation.packageName ?? tag}`);
  }

  if (findBlockingViolations({ args, violations }).length > noViolations) {
    process.exitCode = 1;
  }
};

main();
