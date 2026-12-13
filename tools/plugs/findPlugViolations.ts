// Local on purpose: tools stay dependency-free and do not import the shared utilities package.
type Nullable<Value> = Value | null;

export type PlugEntry = { id: string; file: string; fakes: string; replacedIn: string };
export type PlugFile = { path: string; firstLine: string };

export const plugViolationCode = {
  bad_plug_header: "bad_plug_header",
  missing_plug_file: "missing_plug_file",
  plugs_on_release_tag: "plugs_on_release_tag",
  unlisted_plug: "unlisted_plug"
} as const;
export type PlugViolationCode = (typeof plugViolationCode)[keyof typeof plugViolationCode];

export type PlugViolation = { code: PlugViolationCode; path: string };

const headerPatterns = {
  sql: /^-- PLUG P\d+: .+\. Replaced in M\d+\.$/,
  ts: /^\/\/ PLUG P\d+: .+\. Replaced in M\d+\.$/
} as const;

const headerPatternFor = (path: string): RegExp =>
  path.endsWith(".plug.sql") ? headerPatterns.sql : headerPatterns.ts;

// A release tag with a prerelease suffix (`-`) is allowed to ship plugs; open decision 7 decides the rest.
const isBlockingReleaseTag = (releaseTag: Nullable<string>): releaseTag is string =>
  releaseTag !== null && !releaseTag.includes("-");

const unlistedViolations = ({
  files,
  inventory
}: {
  files: readonly PlugFile[];
  inventory: readonly PlugEntry[];
}): readonly PlugViolation[] => {
  const listedFiles = new Set(inventory.map((entry) => entry.file));

  return files.flatMap((file) =>
    !listedFiles.has(file.path) ? [{ code: plugViolationCode.unlisted_plug, path: file.path }] : []
  );
};

const missingFileViolations = ({
  files,
  inventory
}: {
  files: readonly PlugFile[];
  inventory: readonly PlugEntry[];
}): readonly PlugViolation[] => {
  const presentFiles = new Set(files.map((file) => file.path));

  return inventory.flatMap((entry) =>
    !presentFiles.has(entry.file) ? [{ code: plugViolationCode.missing_plug_file, path: entry.file }] : []
  );
};

const headerViolations = (files: readonly PlugFile[]): readonly PlugViolation[] =>
  files.flatMap((file) =>
    !headerPatternFor(file.path).test(file.firstLine)
      ? [{ code: plugViolationCode.bad_plug_header, path: file.path }]
      : []
  );

const releaseTagViolations = ({
  inventory,
  releaseTag
}: {
  inventory: readonly PlugEntry[];
  releaseTag: Nullable<string>;
}): readonly PlugViolation[] =>
  isBlockingReleaseTag(releaseTag) && inventory.length > 0
    ? [{ code: plugViolationCode.plugs_on_release_tag, path: releaseTag }]
    : [];

export const findPlugViolations = ({
  files,
  inventory,
  releaseTag
}: {
  files: readonly PlugFile[];
  inventory: readonly PlugEntry[];
  releaseTag: Nullable<string>;
}): readonly PlugViolation[] => [
  ...unlistedViolations({ files, inventory }),
  ...missingFileViolations({ files, inventory }),
  ...headerViolations(files),
  ...releaseTagViolations({ inventory, releaseTag })
];
