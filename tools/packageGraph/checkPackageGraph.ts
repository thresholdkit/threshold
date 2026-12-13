import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { allowedEdges } from "./allowedEdges.ts";
import { type WorkspacePackage, findViolations } from "./findViolations.ts";

interface PackageManifest {
  name: string;
  license?: string;
  dependencies?: Readonly<Record<string, string>>;
  devDependencies?: Readonly<Record<string, string>>;
  peerDependencies?: Readonly<Record<string, string>>;
  inlinedDependencies?: Readonly<Record<string, string>>;
  bundleDependencies?: boolean | readonly string[];
}

const workspaceRoots = ["packages", "apps"],
  packageDirs = (root: string): readonly string[] => {
    if (!existsSync(root)) {
      return [];
    }
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, "package.json")))
      .map((entry) => join(root, entry.name));
  },
  readManifest = (dir: string): PackageManifest => {
    const manifest: PackageManifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    return manifest;
  },
  isBundling = (manifest: PackageManifest): boolean =>
    manifest.inlinedDependencies !== undefined || Boolean(manifest.bundleDependencies),
  toWorkspacePackage = (dir: string): WorkspacePackage => {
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
  },
  packages = workspaceRoots.flatMap(packageDirs).map(toWorkspacePackage),
  violations = findViolations({ allowedEdges, packages });

for (const violation of violations) {
  console.error(`${violation.code} ${violation.packageName}: ${violation.detail}`);
}

if (violations.length > 0) {
  process.exitCode = 1;
}
