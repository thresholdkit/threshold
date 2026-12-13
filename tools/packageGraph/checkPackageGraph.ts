import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { allowedEdges } from "./allowedEdges.ts";
import { type WorkspacePackage, findViolations } from "./findViolations.ts";

type PackageManifest = {
  name: string;
  license?: string;
  private?: boolean;
  dependencies?: Readonly<Record<string, string>>;
  devDependencies?: Readonly<Record<string, string>>;
  peerDependencies?: Readonly<Record<string, string>>;
  inlinedDependencies?: Readonly<Record<string, string>>;
  bundleDependencies?: boolean | readonly string[];
};

const workspaceRoots = ["packages", "apps"];
const noViolations = 0;

const packageDirs = (root: string): readonly string[] => {
  if (!existsSync(root)) {
    return [];
  }
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, "package.json")))
    .map((entry) => join(root, entry.name));
};

const readManifest = (dir: string): PackageManifest => JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));

const isBundling = (manifest: PackageManifest): boolean =>
  manifest.inlinedDependencies !== undefined || Boolean(manifest.bundleDependencies);

const toWorkspacePackage = (dir: string): WorkspacePackage => {
  const manifest = readManifest(dir);
  return {
    bundles: isBundling(manifest),
    dependencies: Object.keys(manifest.dependencies ?? {}),
    devDependencies: Object.keys(manifest.devDependencies ?? {}),
    dir,
    hasLicenseFile: existsSync(join(dir, "LICENSE")),
    license: manifest.license ?? null,
    name: manifest.name,
    peerDependencies: Object.keys(manifest.peerDependencies ?? {}),
    private: manifest.private === true
  };
};

const packages = workspaceRoots.flatMap(packageDirs).map(toWorkspacePackage);
const violations = findViolations({ allowedEdges, packages });

for (const violation of violations) {
  console.error(`${violation.code} ${violation.packageName}: ${violation.detail}`);
}

if (violations.length > noViolations) {
  process.exitCode = 1;
}
