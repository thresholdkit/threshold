import { describe, expect, it } from "vite-plus/test";

import { type Manifest, findReleaseViolations, isSemver, nextPatch, setVersions } from "./versions.ts";

const publicPackage = { name: "@thresholdkit/lint", private: false, version: "0.0.0" } as const satisfies Manifest;
const otherPublicPackage = {
  name: "@thresholdkit/tsconfig",
  private: false,
  version: "0.0.0"
} as const satisfies Manifest;
const rootManifest = { name: "threshold", private: true, version: "0.0.0" } as const satisfies Manifest;

const cleanInput = {
  manifests: [
    { ...publicPackage, version: "0.1.0" },
    { ...otherPublicPackage, version: "0.1.0" },
    { ...rootManifest, version: "0.1.0" }
  ],
  onMain: true,
  plugCount: 0,
  publishedNames: new Set(["@thresholdkit/lint", "@thresholdkit/tsconfig"]),
  tag: "v0.1.0"
} as const;

const codesOf = (violations: ReturnType<typeof findReleaseViolations>["violations"]): readonly string[] =>
  violations.map((violation) => violation.code);

describe("isSemver", () => {
  it("accepts MAJOR.MINOR.PATCH with an optional prerelease", () => {
    expect(isSemver("0.0.1")).toBe(true);
    expect(isSemver("0.1.0-dev.1")).toBe(true);
  });

  it("rejects partial or prefixed versions", () => {
    expect(isSemver("v1")).toBe(false);
    expect(isSemver("01.0.0")).toBe(false);
    expect(isSemver("0.1")).toBe(false);
  });
});

describe("nextPatch", () => {
  it("increments the patch number", () => {
    expect(nextPatch("0.0.3")).toBe("0.0.4");
  });

  it("throws for a prerelease input", () => {
    expect(() => nextPatch("0.1.0-dev.1")).toThrow();
  });

  it("throws for malformed input", () => {
    expect(() => nextPatch("v1")).toThrow();
    expect(() => nextPatch("01.0.0")).toThrow();
  });
});

describe("setVersions", () => {
  it("sets every non-private manifest and leaves private ones unchanged", () => {
    const result = setVersions({
      manifests: [publicPackage, rootManifest],
      version: "0.0.1"
    });

    expect(result).toEqual([{ ...publicPackage, version: "0.0.1" }, rootManifest]);
  });
});

describe("findReleaseViolations", () => {
  it("short-circuits to invalid_tag before the other checks", () => {
    const result = findReleaseViolations({
      manifests: [{ ...publicPackage, version: "0.0.9" }],
      onMain: false,
      plugCount: 2,
      publishedNames: new Set(),
      tag: "0.1.0"
    });

    expect(result).toEqual({
      distTag: "next",
      violations: [{ code: "invalid_tag", packageName: null }]
    });
  });

  it("reports no violations for a clean input", () => {
    const result = findReleaseViolations(cleanInput);

    expect(result.violations).toEqual([]);
    expect(result.distTag).toBe("latest");
  });

  it("reports invalid_tag for a tag without a v prefix or with a partial version", () => {
    expect(codesOf(findReleaseViolations({ ...cleanInput, tag: "0.1.0" }).violations)).toEqual(["invalid_tag"]);
    expect(codesOf(findReleaseViolations({ ...cleanInput, tag: "v1" }).violations)).toEqual(["invalid_tag"]);
  });

  it("reports version_mismatch naming the package", () => {
    const result = findReleaseViolations({
      ...cleanInput,
      manifests: [{ ...publicPackage, version: "0.0.9" }]
    });

    expect(result.violations).toEqual([{ code: "version_mismatch", packageName: "@thresholdkit/lint" }]);
  });

  it("reports not_on_main when the tag commit is not on main", () => {
    expect(codesOf(findReleaseViolations({ ...cleanInput, onMain: false }).violations)).toEqual(["not_on_main"]);
  });

  it("reports first_publish_required for a name absent from the registry", () => {
    const result = findReleaseViolations({
      ...cleanInput,
      publishedNames: new Set(["@thresholdkit/tsconfig"])
    });

    expect(result.violations).toEqual([{ code: "first_publish_required", packageName: "@thresholdkit/lint" }]);
  });

  it("reports plugs_on_release for a non-prerelease tag with plugs, and none for a prerelease", () => {
    expect(codesOf(findReleaseViolations({ ...cleanInput, plugCount: 2 }).violations)).toEqual(["plugs_on_release"]);

    const prerelease = findReleaseViolations({
      ...cleanInput,
      manifests: cleanInput.manifests.map((manifest) => ({ ...manifest, version: "0.1.0-dev.1" })),
      plugCount: 2,
      tag: "v0.1.0-dev.1"
    });
    expect(prerelease.violations).toEqual([]);
  });

  it("uses the next dist tag for a prerelease or when plugs exist", () => {
    const prerelease = findReleaseViolations({
      ...cleanInput,
      manifests: cleanInput.manifests.map((manifest) => ({ ...manifest, version: "0.1.0-dev.1" })),
      tag: "v0.1.0-dev.1"
    });

    expect(prerelease.distTag).toBe("next");
    expect(findReleaseViolations({ ...cleanInput, plugCount: 1 }).distTag).toBe("next");
  });
});
