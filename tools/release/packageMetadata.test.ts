import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const packagesDir = join(import.meta.dirname, "..", "..", "packages");
const repositoryUrl = "https://github.com/thresholdkit/threshold";
const issuesUrl = `${repositoryUrl}/issues`;
const minKeywords = 4;
const maxKeywords = 8;
const readmeFile = "README.md";
const manifestFile = "package.json";

type PackageManifest = {
  name: string;
  description?: unknown;
  homepage?: unknown;
  bugs?: { url?: unknown };
  keywords?: unknown;
};

const packageDirs = readdirSync(packagesDir, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? [entry.name] : []
);

describe.each(packageDirs)("packages/%s", (dir) => {
  const root = join(packagesDir, dir);
  const manifest: PackageManifest = JSON.parse(readFileSync(join(root, manifestFile), "utf8"));
  const packageUrl = `${repositoryUrl}/tree/main/packages/${dir}#readme`;

  it("has a README.md that starts with its package name", () => {
    const readmePath = join(root, readmeFile);

    expect(existsSync(readmePath)).toBe(true);
    expect(readFileSync(readmePath, "utf8").startsWith(`# ${manifest.name}\n`)).toBe(true);
  });

  it("has a one-sentence description", () => {
    expect(typeof manifest.description).toBe("string");
    expect(String(manifest.description)).toMatch(/^[^\n]+\.$/);
  });

  it("points homepage at its README on GitHub", () => {
    expect(manifest.homepage).toBe(packageUrl);
  });

  it("points bugs at the issue tracker", () => {
    expect(manifest.bugs?.url).toBe(issuesUrl);
  });

  it("has between 4 and 8 keywords", () => {
    const count = Array.isArray(manifest.keywords) ? manifest.keywords.length : 0;

    expect(count).toBeGreaterThanOrEqual(minKeywords);
    expect(count).toBeLessThanOrEqual(maxKeywords);
  });
});
