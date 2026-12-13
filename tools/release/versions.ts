// Local on purpose: tools stay dependency-free and do not import the shared utilities package.
type Nullable<Value> = Value | null;

export type Manifest = { name: string; private: boolean; version: string };

export const releaseDistTag = {
  latest: "latest",
  next: "next"
} as const;
export type ReleaseDistTag = (typeof releaseDistTag)[keyof typeof releaseDistTag];

export const releaseViolationCode = {
  first_publish_required: "first_publish_required",
  invalid_tag: "invalid_tag",
  not_on_main: "not_on_main",
  plugs_on_release: "plugs_on_release",
  version_mismatch: "version_mismatch"
} as const;
export type ReleaseViolationCode = (typeof releaseViolationCode)[keyof typeof releaseViolationCode];

export type ReleaseViolation = { code: ReleaseViolationCode; packageName: Nullable<string> };

const releaseTagPrefix = "v";
const prereleaseSeparator = "-";
const numericPart = String.raw`(?:0|[1-9]\d*)`;
const semverPattern = new RegExp(`^${numericPart}\\.${numericPart}\\.${numericPart}(?:-[0-9A-Za-z.-]+)?$`);
const patchIncrement = 1;
const noPlugs = 0;

export const isSemver = (version: string): boolean => semverPattern.test(version);

const isPrerelease = (version: string): boolean => version.includes(prereleaseSeparator);

export const nextPatch = (version: string): string => {
  if (!isSemver(version) || isPrerelease(version)) {
    throw new Error(`nextPatch needs a release version, got "${version}"`);
  }
  const [major, minor, patch] = version.split(".");
  return `${major}.${minor}.${Number(patch) + patchIncrement}`;
};

export const setVersions = ({
  manifests,
  version
}: {
  manifests: readonly Manifest[];
  version: string;
}): readonly Manifest[] => manifests.map((manifest) => (manifest.private ? manifest : { ...manifest, version }));

const tagViolation = (): readonly ReleaseViolation[] => [{ code: releaseViolationCode.invalid_tag, packageName: null }];

const versionMismatchViolations = ({
  manifests,
  version
}: {
  manifests: readonly Manifest[];
  version: string;
}): readonly ReleaseViolation[] =>
  manifests.flatMap((manifest) =>
    manifest.version === version ? [] : [{ code: releaseViolationCode.version_mismatch, packageName: manifest.name }]
  );

const publishedViolations = ({
  manifests,
  publishedNames
}: {
  manifests: readonly Manifest[];
  publishedNames: ReadonlySet<string>;
}): readonly ReleaseViolation[] =>
  manifests.flatMap((manifest) =>
    !manifest.private && !publishedNames.has(manifest.name)
      ? [{ code: releaseViolationCode.first_publish_required, packageName: manifest.name }]
      : []
  );

export const findReleaseViolations = ({
  manifests,
  onMain,
  plugCount,
  publishedNames,
  tag
}: {
  tag: string;
  manifests: readonly Manifest[];
  onMain: boolean;
  publishedNames: ReadonlySet<string>;
  plugCount: number;
}): { violations: readonly ReleaseViolation[]; distTag: ReleaseDistTag } => {
  const version = tag.startsWith(releaseTagPrefix) ? tag.slice(releaseTagPrefix.length) : "";

  if (!isSemver(version)) {
    return { distTag: releaseDistTag.next, violations: tagViolation() };
  }

  const prerelease = isPrerelease(version);
  const hasPlugs = plugCount > noPlugs;
  const violations: readonly ReleaseViolation[] = [
    ...versionMismatchViolations({ manifests, version }),
    ...(onMain ? [] : [{ code: releaseViolationCode.not_on_main, packageName: null }]),
    ...publishedViolations({ manifests, publishedNames }),
    ...(hasPlugs && !prerelease ? [{ code: releaseViolationCode.plugs_on_release, packageName: null }] : [])
  ];

  return {
    distTag: prerelease || hasPlugs ? releaseDistTag.next : releaseDistTag.latest,
    violations
  };
};
