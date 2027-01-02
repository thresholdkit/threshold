import { applyErrorCodes } from "@thresholdkit/domain";
import { type ApplyRequest, hashValue } from "@thresholdkit/migration-protocol";
import { ok, type UnionOf } from "@thresholdkit/utilities";
import { relative } from "node:path";
import { match } from "ts-pattern";

import { applyFailures, type Done, requestApply } from "../catalog/requestApply";
import { requestLedger } from "../catalog/requestLedger";
import { readSettings, type Settings } from "../client/readSettings";
import { thresholdErrorCodes } from "../client/thresholdError";
import { type Environment, readCommandSettings } from "../config/readCommandSettings";
import { N413BodyTooLargeResponseCode } from "../gen/rootApi";
import { askServer } from "./askServer";
import { commandErrorCodes, type CommandFailure, failed } from "./commandFailure";
import { countOf } from "./countOf";
import { findPending } from "./findPending";
import { loadMigration } from "./loadMigration";
import { type MigrationFile, readMigrationFiles } from "./readMigrationFiles";

// With one of these codes, and no step named, the server refused because the catalog is not what was read at the start.
const raceCodes = new Set<string>([
  applyErrorCodes.alreadyApplied,
  applyErrorCodes.checksumMismatch,
  applyErrorCodes.headMismatch,
  applyErrorCodes.outOfOrder,
  applyErrorCodes.stepMismatch
]);

// How the line of a refusal ends: after one file, or after the check of all of them.
const untouched = { file: "Not applied.", run: "Nothing was applied." } as const;

type Report = (line: string) => void;

type CheckedFile = Extract<ApplyRequest, { dryRun: true }>["files"][number];
type AgreedFile = Extract<ApplyRequest, { dryRun: false }>["files"][number];

type LoadedMigration = Readonly<{ file: CheckedFile }>;

type Applying = Readonly<{
  head: ApplyRequest["expectedHeadVersion"];
  migrations: ReadonlyArray<LoadedMigration>;
  report: Report;
  settings: Settings;
}>;

const toSentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

// Loads every file before the first is sent, so that a broken one stops the run before it changes anything.
const loadEach = async (files: ReadonlyArray<MigrationFile>) => {
  const migrations: LoadedMigration[] = [];

  for (const file of files) {
    // One at a time: the failure is that of the first broken file.
    const loaded = await loadMigration(file);

    if (!loaded.ok) {
      return loaded;
    }

    const ops = await Promise.all(
      loaded.ops.map(async (op, index) => ({ hash: await hashValue(op), id: index + 1, op, path: `steps[${index}]` }))
    );
    migrations.push({ file: { checksum: file.checksum, migration: file.name, ops } });
  }

  return ok({ migrations });
};

const reportWarnings = ({ done, migration, report }: { done: Done; migration: string; report: Report }) => {
  for (const { code, message, opId } of done.warnings) {
    const step = opId === undefined ? "" : `, step ${opId}`;
    report(`Warning (${code}) in ${migration}${step}: ${message}`);
  }
};

const describeApplyFailure = ({
  ending,
  migration,
  refusal
}: {
  ending: UnionOf<typeof untouched>;
  migration: string;
  refusal: Extract<Awaited<ReturnType<typeof requestApply>>, { ok: false }>;
}) => {
  const { code, kind, message, requestId, step } = refusal;
  const at = step === null ? migration : `${migration}, step ${step}`;

  return match(kind)
    .with(applyFailures.refused, () => {
      // A step that is named reached the server changed, which is not the doing of another run.
      const race =
        step === null && raceCodes.has(code) ? " The catalog changed during this run: run the command again." : "";

      return failed({ code, message: `${at}: ${toSentence(message)} ${ending}${race}`, requestId });
    })
    .with(applyFailures.unknown, () =>
      failed({
        code: commandErrorCodes.outcomeUnknown,
        message: `whether ${migration} is applied is not known. ${toSentence(message)} Run \`threshold migrate latest\` again: it reads from the server what is applied.`,
        requestId
      })
    )
    .exhaustive();
};

// One request for each file, each in a transaction of its own.
const applyEach = async ({
  files,
  head,
  report,
  settings
}: Omit<Applying, "migrations"> & Readonly<{ files: ReadonlyArray<AgreedFile> }>) => {
  let expectedHeadVersion = head;

  for (const file of files) {
    const applied = await requestApply({
      request: { dryRun: false, expectedHeadVersion, files: [file] },
      settings
    });

    if (!applied.ok) {
      return describeApplyFailure({ ending: untouched.file, migration: file.migration, refusal: applied });
    }

    for (const done of applied.done) {
      const steps = countOf({ count: file.ops.length, noun: "step" });
      report(`Applied ${file.migration}: ${steps}, catalog version ${done.after ?? "none"}.`);
      reportWarnings({ done, migration: file.migration, report });
      expectedHeadVersion = done.after;
    }
  }

  const count = countOf({ count: files.length, noun: "migration" });

  return ok({ line: `Applied ${count}. Run \`threshold generate\` to update the structure.` });
};

// All files in one request, as each one starts from what the one before would leave.
const requestDryRun = async ({ head, migrations, settings }: Applying) => {
  const files = migrations.map(({ file }) => file);

  return requestApply({ request: { dryRun: true, expectedHeadVersion: head, files }, settings });
};

type DryRun = Awaited<ReturnType<typeof requestDryRun>>;

const describeDryRunFailure = ({
  ending,
  migrations,
  refusal
}: {
  ending: UnionOf<typeof untouched>;
  migrations: Applying["migrations"];
  refusal: Extract<DryRun, { ok: false }>;
}) => {
  // The server refuses the whole check above its limit before it reads any file, so no single file is the cause.
  if (refusal.code === N413BodyTooLargeResponseCode.body_too_large && migrations.length > 1) {
    return failed({
      code: refusal.code,
      message: `The ${migrations.length} pending migrations are together larger than the server takes in one request. Nothing was applied. Move the later files out of the folder, apply the rest, then put them back and run the command again.`,
      requestId: refusal.requestId
    });
  }

  // The server checks the files in order, so the failing one is the first without a `done`.
  return describeApplyFailure({ ending, migration: migrations[refusal.done.length]?.file.migration ?? "", refusal });
};

const checkOnly = async (applying: Applying) => {
  const { migrations, report } = applying;
  const checked = await requestDryRun(applying);

  for (const [index, done] of checked.done.entries()) {
    const file = migrations[index]?.file;

    if (file !== undefined) {
      report(`Would apply ${file.migration}: ${countOf({ count: file.ops.length, noun: "step" })}.`);
      reportWarnings({ done, migration: file.migration, report });
    }
  }

  if (!checked.ok) {
    return describeDryRunFailure({ ending: untouched.file, migrations, refusal: checked });
  }

  const count = countOf({ count: migrations.length, noun: "migration" });

  return ok({ line: `Dry run: ${count} would apply. Nothing was changed.` });
};

// Each file commits on its own, so all are checked first: a later one that cannot apply then stops the run before the
// first is applied. Each is then sent with what the server answered for it, and is applied only as agreed.
const checkAndApply = async (applying: Applying) => {
  const { migrations } = applying;
  const checked = await requestDryRun(applying);

  if (!checked.ok) {
    return describeDryRunFailure({ ending: untouched.run, migrations, refusal: checked });
  }

  const files = migrations.flatMap(({ file }, index) => {
    const agreement = checked.done[index]?.agreement;

    return agreement === undefined ? [] : [{ ...file, agreement }];
  });

  return files.length < migrations.length
    ? failed({
        code: thresholdErrorCodes.invalidResponse,
        message: `The server did not agree to every file. Upgrade it and this package together. ${untouched.run}`
      })
    : applyEach({ ...applying, files });
};

const applyPending = async ({
  directory,
  given,
  isDryRun,
  migrationsFolder,
  report
}: {
  directory: string;
  given: Parameters<typeof readSettings>[0];
  isDryRun: boolean;
  migrationsFolder: string;
  report: Report;
}) => {
  const settings = await askServer(async () => readSettings(given));

  if (!settings.ok) {
    return settings;
  }

  const read = await readMigrationFiles(migrationsFolder);

  if (!read.ok) {
    return read;
  }

  const ledger = await askServer(async () => requestLedger(settings.answer));

  if (!ledger.ok) {
    return ledger;
  }

  const found = findPending({ files: read.migrations, ledger: ledger.answer });

  if (!found.ok) {
    return found;
  }

  const { head, pending } = found;

  if (pending.length === 0) {
    const count = read.migrations.length;
    const applied = `${countOf({ count, noun: "migration" })} ${count === 1 ? "is" : "are"} applied`;

    return ok({
      line:
        count === 0
          ? `Nothing to apply: ${relative(directory, migrationsFolder)} has no migrations.`
          : `Nothing to apply: ${applied}.`
    });
  }

  const loaded = await loadEach(pending);

  if (!loaded.ok) {
    return loaded;
  }

  const applying = { head, migrations: loaded.migrations, report, settings: settings.answer };

  return isDryRun ? checkOnly(applying) : checkAndApply(applying);
};

// Applies the pending migration files, or with `isDryRun` only checks them on the server. Each line of the progress
// goes to `report`, and the last line or the failure is returned.
export const migrateLatest = async ({
  directory,
  env,
  isDryRun,
  report
}: {
  directory: string;
  env: Environment;
  isDryRun: boolean;
  report: Report;
}) => {
  const settings = await readCommandSettings({ directory, env });

  if (!settings.ok) {
    return settings;
  }

  const { given, migrationsFolder } = settings;
  // Every line of this command, as a file, its error and the server can each quote the key.
  // An empty key is refused further on, and replacing it would put `[key]` between all letters of that failure.
  const hideKey = (text: string) => (given.key === "" ? text : text.replaceAll(given.key, "[key]"));
  const redact = (text: string) => hideKey(text).replaceAll(/\s+/g, " ");
  const result = await applyPending({
    directory,
    given,
    isDryRun,
    migrationsFolder,
    report: (line) => report(redact(line))
  });

  if (result.ok) {
    return ok({ line: redact(result.line) });
  }

  const { code, message, requestId }: CommandFailure = result.failure;

  return failed({
    code: redact(code),
    message: redact(message),
    requestId: requestId === null ? null : redact(requestId)
  });
};
