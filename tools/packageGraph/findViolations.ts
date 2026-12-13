import type { AllowedEdges } from "./allowedEdges.ts";

// Local on purpose: tools stay dependency-free and do not import the shared utilities package.
type Nullable<T> = T | null;

export type PackageLicense = "MIT" | "AGPL-3.0-only";

export interface WorkspacePackage {
  name: string;
  dir: string;
  private: boolean;
  license: Nullable<string>;
  hasLicenseFile: boolean;
  bundles: boolean;
  dependencies: readonly string[];
  devDependencies: readonly string[];
  peerDependencies: readonly string[];
}

export type ViolationCode =
  | "missing_license"
  | "missing_license_file"
  | "invalid_license"
  | "license_direction"
  | "forbidden_edge";

export interface Violation {
  code: ViolationCode;
  packageName: string;
  detail: string;
}

interface Workspace {
  packages: readonly WorkspacePackage[];
  allowedEdges: AllowedEdges;
}

const packageLicenses: readonly PackageLicense[] = ["MIT", "AGPL-3.0-only"],
  agplLicense: PackageLicense = "AGPL-3.0-only",
  mitLicense: PackageLicense = "MIT",
  thresholdScope = "@thresholdkit/",
  isPackageLicense = (license: string): license is PackageLicense =>
    packageLicenses.some((allowed) => allowed === license),
  licenseFieldViolations = (pkg: WorkspacePackage): readonly Violation[] => {
    if (pkg.license === null) {
      return [{ code: "missing_license", detail: "public package has no license field", packageName: pkg.name }];
    }
    if (!isPackageLicense(pkg.license)) {
      return [
        {
          code: "invalid_license",
          detail: `license "${pkg.license}" is not MIT or AGPL-3.0-only`,
          packageName: pkg.name
        }
      ];
    }
    return [];
  },
  licenseFileViolations = (pkg: WorkspacePackage): readonly Violation[] =>
    pkg.hasLicenseFile
      ? []
      : [{ code: "missing_license_file", detail: "no LICENSE file in package", packageName: pkg.name }],
  licenseDirectionViolations = (
    pkg: WorkspacePackage,
    packagesByName: ReadonlyMap<string, WorkspacePackage>
  ): readonly Violation[] => {
    if (pkg.license !== mitLicense) {
      return [];
    }
    const declared = [...pkg.dependencies, ...pkg.peerDependencies, ...(pkg.bundles ? pkg.devDependencies : [])];
    return declared
      .filter((depName) => packagesByName.get(depName)?.license === agplLicense)
      .map((depName): Violation => ({
        code: "license_direction",
        detail: `depends on ${depName} (${agplLicense}); MIT packages must not depend on AGPL packages`,
        packageName: pkg.name
      }));
  },
  edgeViolations = (pkg: WorkspacePackage, { packages, allowedEdges }: Workspace): readonly Violation[] => {
    const workspaceNames = new Set(packages.map((workspacePackage) => workspacePackage.name)),
      allowed = allowedEdges[pkg.name] ?? [],
      declared = [...pkg.dependencies, ...pkg.peerDependencies, ...pkg.devDependencies];
    return declared
      .filter(
        (depName) => depName.startsWith(thresholdScope) && workspaceNames.has(depName) && !allowed.includes(depName)
      )
      .map((depName): Violation => ({
        code: "forbidden_edge",
        detail: `depends on ${depName}, which is not in allowedEdges for ${pkg.name}`,
        packageName: pkg.name
      }));
  };

export const findViolations = (workspace: Workspace): readonly Violation[] => {
  const packagesByName = new Map(workspace.packages.map((pkg) => [pkg.name, pkg] as const));
  return workspace.packages.flatMap((pkg) => {
    if (pkg.private) {
      return edgeViolations(pkg, workspace);
    }
    return [
      ...licenseFieldViolations(pkg),
      ...licenseFileViolations(pkg),
      ...licenseDirectionViolations(pkg, packagesByName),
      ...edgeViolations(pkg, workspace)
    ];
  });
};
