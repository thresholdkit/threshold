import type { Nullable } from "@thresholdkit/utilities";

export type Manifest = { name: string; private: boolean; version: string };

export const releaseViolationCode = {
  first_publish_required: "first_publish_required",
  invalid_tag: "invalid_tag",
  not_on_main: "not_on_main",
  version_mismatch: "version_mismatch"
} as const;
export type ReleaseViolationCode = (typeof releaseViolationCode)[keyof typeof releaseViolationCode];

export type ReleaseViolation = { code: ReleaseViolationCode; packageName: Nullable<string> };

const releaseTagPrefix = "v";
const prereleaseSeparator = "-";
const numericPart = String.raw`(?:0|[1-9]\d*)`;
const prereleaseIdentifier = String.raw`[0-9A-Za-z-]+`;
const semverPattern = new RegExp(
  `^${numericPart}\\.${numericPart}\\.${numericPart}(?:-${prereleaseIdentifier}(?:\\.${prereleaseIdentifier})*)?$`
);
const patchIncrement = 1;

export const isSemver = (version: string): boolean => semverPattern.test(version);

const releaseTagFlag = "--tag";

const releaseTagFromVersion = (version: string): string => `${releaseTagPrefix}${version}`;

// A missing flag means a manual run, so the tag comes from the root version. A flag without a value resolves to ""
// and fails as invalid_tag instead of falling back.
export const resolveReleaseTag = ({
  args,
  rootVersion
}: {
  args: ReadonlyArray<string>;
  rootVersion: string;
}): string => {
  const index = args.indexOf(releaseTagFlag);
  if (index === -1) {
    return releaseTagFromVersion(rootVersion);
  }
  return args[index + 1] ?? "";
};

const allowFirstPublishFlag = "--allow-first-publish";

// A release is prepared before its new packages exist on npm, so there the flag lets them pass.
export const findBlockingViolations = ({
  args,
  violations
}: {
  args: ReadonlyArray<string>;
  violations: ReadonlyArray<ReleaseViolation>;
}): ReadonlyArray<ReleaseViolation> =>
  args.includes(allowFirstPublishFlag)
    ? violations.filter(({ code }) => code !== releaseViolationCode.first_publish_required)
    : violations;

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
  manifests: ReadonlyArray<Manifest>;
  version: string;
}): ReadonlyArray<Manifest> => manifests.map((manifest) => (manifest.private ? manifest : { ...manifest, version }));

const tagViolation = (): ReadonlyArray<ReleaseViolation> => [
  { code: releaseViolationCode.invalid_tag, packageName: null }
];

const versionMismatchViolations = ({
  manifests,
  version
}: {
  manifests: ReadonlyArray<Manifest>;
  version: string;
}): ReadonlyArray<ReleaseViolation> =>
  manifests.flatMap((manifest) =>
    manifest.version === version ? [] : [{ code: releaseViolationCode.version_mismatch, packageName: manifest.name }]
  );

const publishedViolations = ({
  manifests,
  publishedNames
}: {
  manifests: ReadonlyArray<Manifest>;
  publishedNames: ReadonlySet<string>;
}): ReadonlyArray<ReleaseViolation> =>
  manifests.flatMap((manifest) =>
    !manifest.private && !publishedNames.has(manifest.name)
      ? [{ code: releaseViolationCode.first_publish_required, packageName: manifest.name }]
      : []
  );

// A private package is never published and `release:bump` leaves it alone, so it takes no part. The root does: its
// version names the release.
export const releaseManifests = ({
  packages,
  root
}: {
  packages: ReadonlyArray<Manifest>;
  root: Manifest;
}): ReadonlyArray<Manifest> => [root, ...packages.filter((manifest) => !manifest.private)];

export const findReleaseViolations = ({
  manifests,
  onMain,
  publishedNames,
  tag
}: {
  tag: string;
  manifests: ReadonlyArray<Manifest>;
  onMain: boolean;
  publishedNames: ReadonlySet<string>;
}): ReadonlyArray<ReleaseViolation> => {
  const version = tag.startsWith(releaseTagPrefix) ? tag.slice(releaseTagPrefix.length) : "";

  if (!isSemver(version)) {
    return tagViolation();
  }

  return [
    ...versionMismatchViolations({ manifests, version }),
    ...(onMain ? [] : [{ code: releaseViolationCode.not_on_main, packageName: null }]),
    ...publishedViolations({ manifests, publishedNames })
  ];
};
