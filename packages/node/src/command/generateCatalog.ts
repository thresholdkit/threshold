import { applyErrorCodes } from "@thresholdkit/domain";
import { nook, ok } from "@thresholdkit/utilities";
import { readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

import type { Structure } from "../structure/structure";
import type { MigrationFile } from "./readMigrationFiles";

import { requestLedger } from "../catalog/requestLedger";
import { readSettings } from "../client/readSettings";
import { askServer } from "./askServer";
import { commandErrorCodes, failed } from "./commandFailure";
import { countOf } from "./countOf";
import { describeFileFault, isMissingFile } from "./fileFault";
import { pendingOf } from "./findPending";
import { CATALOG_FILE, GENERATED_LINE, renderCatalog, renderTypingConfig } from "./renderCatalog";
import { replaceFile } from "./replaceFile";

const CONFIG_FILE = "tsconfig.json";

type Target = Readonly<{ content: string; file: string; path: string }>;

// Beside the structure there can be files of the app, such as its own tsconfig.json.
const checkOwn = async ({ file, path }: Target) => {
  const read = await readFile(file, "utf8").then(
    (content) => ok({ content }),
    (error: unknown) => (isMissingFile(error) ? ok({ content: null }) : nook({ reason: describeFileFault(error) }))
  );

  if (!read.ok) {
    return failed({ code: commandErrorCodes.readFailed, message: `${path} could not be read${read.reason}.` });
  }

  return read.content === null || read.content.startsWith(GENERATED_LINE)
    ? ok()
    : failed({
        code: commandErrorCodes.fileNotGenerated,
        message: `${path} was not written by this command. Give the structure a folder of its own with structureFile.`
      });
};

// Whether this command has written typing beside the structure before. A `catalog.ts` of the app is not one.
export const hasTypingFiles = async (structureFile: string) =>
  readFile(join(dirname(structureFile), CATALOG_FILE), "utf8").then(
    (content) => content.startsWith(GENERATED_LINE),
    () => false
  );

// Writes what types the pending migrations, from the applied catalog. Which files are pending is all it asks of the
// ledger: whether they can be applied is for `migrate latest` to say.
export const generateCatalog = async ({
  catalog,
  directory,
  files,
  given,
  structureFile
}: {
  catalog: Structure;
  directory: string;
  files: ReadonlyArray<MigrationFile>;
  given: Parameters<typeof readSettings>[0];
  structureFile: string;
}) => {
  const ledger = await askServer(async () => requestLedger(readSettings(given)));

  if (!ledger.ok) {
    return ledger;
  }

  // Read after the catalog, so another run can have applied in between. The pending files would then be typed against
  // a catalog that does not hold what the ledger counts as applied.
  if ((ledger.answer.at(-1)?.catalogVersion ?? null) !== catalog.version) {
    return failed({
      code: applyErrorCodes.headMismatch,
      message: "The catalog changed during this run: run the command again."
    });
  }

  const pending = pendingOf({ files, ledger: ledger.answer }).map(({ name }) => name);
  const targetOf = ({ base, content }: { base: string; content: string }): Target => {
    const file = join(dirname(structureFile), base);

    return { content, file, path: relative(directory, file).replaceAll(given.key, "[key]") };
  };
  const targets = [
    targetOf({ base: CATALOG_FILE, content: renderCatalog({ catalog, pending }) }),
    targetOf({ base: CONFIG_FILE, content: renderTypingConfig(pending) })
  ] as const;

  // Both before the first write, so that a refusal leaves both as they were.
  for (const target of targets) {
    const own = await checkOwn(target);

    if (!own.ok) {
      return own;
    }
  }

  let isWritten = false;

  for (const { content, file, path } of targets) {
    const written = await replaceFile({ content, file });

    if (!written.ok) {
      return failed({
        code: commandErrorCodes.writeFailed,
        message: `${path} could not be written${written.reason}.`
      });
    }

    isWritten ||= written.isWritten;
  }

  const names = `${targets[0].path} and ${CONFIG_FILE}`;
  const summary = countOf({ count: pending.length, noun: "pending migration" });

  return ok({ line: isWritten ? `Wrote ${names}: ${summary}.` : `${names} are up to date: ${summary}.` });
};
