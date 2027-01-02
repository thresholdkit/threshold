import { describe, expect, it } from "vite-plus/test";

import {
  type Manifest,
  type ReleaseViolation,
  findBlockingViolations,
  findReleaseViolations,
  isSemver,
  nextPatch,
  releaseManifests,
  resolveReleaseTag,
  setVersions
} from "./versions";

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
  publishedNames: new Set(["@thresholdkit/lint", "@thresholdkit/tsconfig"]),
  tag: "v0.1.0"
} as const;

const codesOf = (violations: ReturnType<typeof findReleaseViolations>): ReadonlyArray<string> =>
  violations.map((violation) => violation.code);

describe("isSemver", () => {
  it("accepts MAJOR.MINOR.PATCH with an optional prerelease", () => {
    expect(isSemver("0.0.1")).toBe(true);
    expect(isSemver("0.1.0-dev.1")).toBe(true);
  });

  it("accepts the prerelease shapes this repo uses", () => {
    expect(isSemver("1.2.3-alpha.1")).toBe(true);
    expect(isSemver("0.1.0-alpha.3")).toBe(true);
    expect(isSemver("1.2.3")).toBe(true);
    expect(isSemver("1.2.3-rc-1")).toBe(true);
  });

  it("rejects partial or prefixed versions", () => {
    expect(isSemver("v1")).toBe(false);
    expect(isSemver("01.0.0")).toBe(false);
    expect(isSemver("0.1")).toBe(false);
  });

  it("rejects empty prerelease identifiers", () => {
    expect(isSemver("1.2.3-alpha..1")).toBe(false);
    expect(isSemver("1.2.3-alpha.")).toBe(false);
    expect(isSemver("1.2.3-.a")).toBe(false);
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

describe("resolveReleaseTag", () => {
  it("derives the tag from the root version when no --tag flag is passed", () => {
    expect(resolveReleaseTag({ args: [], rootVersion: "0.1.0-alpha.0" })).toBe("v0.1.0-alpha.0");
  });

  it("returns the value after --tag", () => {
    expect(resolveReleaseTag({ args: ["--tag", "v0.1.0"], rootVersion: "0.1.0" })).toBe("v0.1.0");
  });

  it("returns an empty tag when --tag has no value so it fails as invalid", () => {
    expect(resolveReleaseTag({ args: ["--tag"], rootVersion: "0.1.0" })).toBe("");
  });
});

describe("findBlockingViolations", () => {
  const allViolations = [
    { code: "invalid_tag", packageName: null },
    { code: "not_on_main", packageName: null },
    { code: "version_mismatch", packageName: "@thresholdkit/lint" },
    { code: "first_publish_required", packageName: "@thresholdkit/lint" }
  ] as const satisfies ReadonlyArray<ReleaseViolation>;
  const allow = ["--allow-first-publish"];

  it.each([
    {
      args: [],
      expected: ["invalid_tag", "not_on_main", "version_mismatch", "first_publish_required"],
      title: "blocks on every violation without the flag",
      violations: allViolations
    },
    {
      args: allow,
      expected: ["invalid_tag", "not_on_main", "version_mismatch"],
      title: "blocks on every other violation with the flag",
      violations: allViolations
    },
    {
      args: allow,
      expected: [],
      title: "lets a release pass whose only violation is a first publish, with the flag",
      violations: allViolations.filter(({ code }) => code === "first_publish_required")
    },
    { args: [], expected: [], title: "lets a release without violations pass", violations: [] }
  ])("$title", ({ args, expected, violations }) => {
    expect(codesOf(findBlockingViolations({ args, violations }))).toEqual(expected);
  });
});

describe("releaseManifests", () => {
  it("lets a private package stay at another version", () => {
    const manifests = releaseManifests({
      packages: [
        { ...publicPackage, version: "0.1.0" },
        { name: "@thresholdkit/server", private: true, version: "0.0.9" }
      ],
      root: { ...rootManifest, version: "0.1.0" }
    });

    expect(
      findReleaseViolations({ manifests, onMain: true, publishedNames: new Set([publicPackage.name]), tag: "v0.1.0" })
    ).toEqual([]);
  });

  it("still holds the root to the version of the release", () => {
    const manifests = releaseManifests({ packages: [], root: rootManifest });

    expect(findReleaseViolations({ manifests, onMain: true, publishedNames: new Set(), tag: "v0.1.0" })).toEqual([
      { code: "version_mismatch", packageName: "threshold" }
    ]);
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
      publishedNames: new Set(),
      tag: "0.1.0"
    });

    expect(result).toEqual([{ code: "invalid_tag", packageName: null }]);
  });

  it("reports no violations for a clean input", () => {
    expect(findReleaseViolations(cleanInput)).toEqual([]);
  });

  it("reports invalid_tag for a tag without a v prefix or with a partial version", () => {
    expect(codesOf(findReleaseViolations({ ...cleanInput, tag: "0.1.0" }))).toEqual(["invalid_tag"]);
    expect(codesOf(findReleaseViolations({ ...cleanInput, tag: "v1" }))).toEqual(["invalid_tag"]);
  });

  it("reports version_mismatch naming the package", () => {
    const violations = findReleaseViolations({
      ...cleanInput,
      manifests: [{ ...publicPackage, version: "0.0.9" }]
    });

    expect(violations).toEqual([{ code: "version_mismatch", packageName: "@thresholdkit/lint" }]);
  });

  it("reports not_on_main when the tag commit is not on main", () => {
    expect(codesOf(findReleaseViolations({ ...cleanInput, onMain: false }))).toEqual(["not_on_main"]);
  });

  it("reports first_publish_required for a name absent from the registry", () => {
    const violations = findReleaseViolations({
      ...cleanInput,
      publishedNames: new Set(["@thresholdkit/tsconfig"])
    });

    expect(violations).toEqual([{ code: "first_publish_required", packageName: "@thresholdkit/lint" }]);
  });

  it("reports no violations for a prerelease, which publishes to latest", () => {
    const prerelease = findReleaseViolations({
      ...cleanInput,
      manifests: cleanInput.manifests.map((manifest) => ({ ...manifest, version: "0.1.0-dev.1" })),
      tag: "v0.1.0-dev.1"
    });

    expect(prerelease).toEqual([]);
  });
});
