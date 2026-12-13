import { describe, expect, it } from "vite-plus/test";

import { type WorkspacePackage, findViolations } from "./findViolations";

const basePackage = {
  bundles: false,
  dependencies: [],
  devDependencies: [],
  dir: "packages/domain",
  hasLicenseFile: true,
  license: "MIT",
  name: "@thresholdkit/domain",
  peerDependencies: [],
  private: false
} as const satisfies WorkspacePackage;
const emptyEdges = {};
const codesOf = (violations: ReturnType<typeof findViolations>): string[] =>
  violations.map((violation) => violation.code);

describe("findViolations", () => {
  it("reports missing_license for a public package without a license field", () => {
    const violations = findViolations({
      allowedEdges: emptyEdges,
      packages: [{ ...basePackage, license: null }]
    });

    expect(codesOf(violations)).toEqual(["missing_license"]);
  });

  it("reports missing_license_file when LICENSE is absent", () => {
    const violations = findViolations({
      allowedEdges: emptyEdges,
      packages: [{ ...basePackage, hasLicenseFile: false }]
    });

    expect(codesOf(violations)).toEqual(["missing_license_file"]);
  });

  it("reports invalid_license for anything other than MIT or AGPL-3.0-only", () => {
    const violations = findViolations({
      allowedEdges: emptyEdges,
      packages: [{ ...basePackage, license: "ISC" }]
    });

    expect(codesOf(violations)).toEqual(["invalid_license"]);
  });

  it("reports license_direction when an MIT package depends on an AGPL package", () => {
    const violations = findViolations({
      allowedEdges: { "@thresholdkit/domain": ["@thresholdkit/engine"] },
      packages: [
        { ...basePackage, dependencies: ["@thresholdkit/engine"] },
        { ...basePackage, dir: "packages/engine", license: "AGPL-3.0-only", name: "@thresholdkit/engine" }
      ]
    });

    expect(codesOf(violations)).toEqual(["license_direction"]);
  });

  it("reports license_direction for devDependencies of a bundling MIT package", () => {
    const engine = { ...basePackage, dir: "packages/engine", license: "AGPL-3.0-only", name: "@thresholdkit/engine" };
    const violations = findViolations({
      allowedEdges: { "@thresholdkit/domain": ["@thresholdkit/engine"] },
      packages: [{ ...basePackage, bundles: true, devDependencies: ["@thresholdkit/engine"] }, engine]
    });

    expect(codesOf(violations)).toEqual(["license_direction"]);
  });

  it("ignores devDependencies of a non-bundling MIT package for licence direction", () => {
    const engine = { ...basePackage, dir: "packages/engine", license: "AGPL-3.0-only", name: "@thresholdkit/engine" };
    const violations = findViolations({
      allowedEdges: { "@thresholdkit/domain": ["@thresholdkit/engine"] },
      packages: [{ ...basePackage, bundles: false, devDependencies: ["@thresholdkit/engine"] }, engine]
    });

    expect(violations).toEqual([]);
  });

  it("reports forbidden_edge for a dependency not in allowedEdges", () => {
    const violations = findViolations({
      allowedEdges: { "@thresholdkit/engine": [] },
      packages: [
        {
          ...basePackage,
          dependencies: ["@thresholdkit/postgres"],
          dir: "packages/engine",
          license: "AGPL-3.0-only",
          name: "@thresholdkit/engine"
        },
        { ...basePackage, dir: "packages/postgres", license: "AGPL-3.0-only", name: "@thresholdkit/postgres" }
      ]
    });

    expect(codesOf(violations)).toEqual(["forbidden_edge"]);
  });

  it("ignores private packages for licence checks but still checks edges", () => {
    const violations = findViolations({
      allowedEdges: { "@thresholdkit/apps-example": [] },
      packages: [
        {
          ...basePackage,
          dependencies: ["@thresholdkit/postgres"],
          dir: "apps/example",
          hasLicenseFile: false,
          license: null,
          name: "@thresholdkit/apps-example",
          private: true
        },
        { ...basePackage, dir: "packages/postgres", license: "AGPL-3.0-only", name: "@thresholdkit/postgres" }
      ]
    });

    expect(codesOf(violations)).toEqual(["forbidden_edge"]);
  });

  it("returns no violations for a clean workspace", () => {
    const violations = findViolations({
      allowedEdges: { "@thresholdkit/engine": ["@thresholdkit/domain"] },
      packages: [
        basePackage,
        {
          ...basePackage,
          dependencies: ["@thresholdkit/domain"],
          dir: "packages/engine",
          license: "AGPL-3.0-only",
          name: "@thresholdkit/engine"
        }
      ]
    });

    expect(violations).toEqual([]);
  });
});
