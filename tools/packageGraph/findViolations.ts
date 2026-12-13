import type { AllowedEdges } from "./allowedEdges.ts";

// Local on purpose: tools stay dependency-free and do not import the shared utilities package.
type Nullable<Value> = Value | null;

const packageLicenses = ["MIT", "AGPL-3.0-only"] as const;

export type PackageLicense = (typeof packageLicenses)[number];

export type WorkspacePackage = {
  name: string;
  dir: string;
  private: boolean;
  license: Nullable<string>;
  hasLicenseFile: boolean;
  bundles: boolean;
  dependencies: readonly string[];
  devDependencies: readonly string[];
  peerDependencies: readonly string[];
};

export type ViolationCode =
  | "missing_license"
  | "missing_license_file"
  | "invalid_license"
  | "license_direction"
  | "forbidden_edge";

export type Violation = {
  code: ViolationCode;
  packageName: string;
  detail: string;
};

type Workspace = {
  packages: readonly WorkspacePackage[];
  allowedEdges: AllowedEdges;
};

const agplLicense: PackageLicense = "AGPL-3.0-only";
const mitLicense: PackageLicense = "MIT";
const thresholdScope = "@thresholdkit/";

const isPackageLicense = (license: string): license is PackageLicense =>
  packageLicenses.some((allowed) => allowed === license);

const licenseFieldViolations = (pkg: WorkspacePackage): readonly Violation[] => {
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
};

const licenseFileViolations = (pkg: WorkspacePackage): readonly Violation[] =>
  pkg.hasLicenseFile
    ? []
    : [{ code: "missing_license_file", detail: "no LICENSE file in package", packageName: pkg.name }];

const licenseDirectionViolations = ({
  pkg,
  packagesByName
}: {
  pkg: WorkspacePackage;
  packagesByName: ReadonlyMap<string, WorkspacePackage>;
}): readonly Violation[] => {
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
};

const edgeViolations = ({
  pkg,
  packages,
  allowedEdges
}: {
  pkg: WorkspacePackage;
  packages: readonly WorkspacePackage[];
  allowedEdges: AllowedEdges;
}): readonly Violation[] => {
  const workspaceNames = new Set(packages.map((workspacePackage) => workspacePackage.name));
  const allowed = allowedEdges[pkg.name] ?? [];
  const declared = [...pkg.dependencies, ...pkg.peerDependencies, ...pkg.devDependencies];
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

export const findViolations = ({ packages, allowedEdges }: Workspace): readonly Violation[] => {
  const packagesByName = new Map(packages.map((pkg) => [pkg.name, pkg] as const));
  return packages.flatMap((pkg) => {
    if (pkg.private) {
      return edgeViolations({ allowedEdges, packages, pkg });
    }
    return [
      ...licenseFieldViolations(pkg),
      ...licenseFileViolations(pkg),
      ...licenseDirectionViolations({ packagesByName, pkg }),
      ...edgeViolations({ allowedEdges, packages, pkg })
    ];
  });
};
