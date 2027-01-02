import { compareMigrationNames } from "@thresholdkit/domain";
import { ok } from "@thresholdkit/utilities";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { commandErrorCodes, failed } from "./commandFailure";
import { describeFileFault } from "./fileFault";
import { isTypeScript, migrationOfFile } from "./migrationName";

export type MigrationFile = Readonly<{ checksum: string; file: string; name: string }>;

// Git can check a file out with other line endings on another machine, where it is still the same migration.
export const checksumOf = (content: string) =>
  createHash("sha256").update(content.replaceAll("\r\n", "\n")).digest("hex");

const readOne = async ({ base, folder }: { base: string; folder: string }) => {
  const file = join(folder, base);

  return { base, checksum: checksumOf(await readFile(file, "utf8")), file, name: migrationOfFile(base) };
};

const readEach = async (folder: string) => {
  const files = existsSync(folder) ? await readdir(folder) : [];

  return Promise.all(files.flatMap((base) => (isTypeScript(base) ? [readOne({ base, folder })] : [])));
};

// The migration files of a folder, in the order in which they are applied. None of them is run.
export const readMigrationFiles = async (folder: string) => {
  const read = await readEach(folder).then(
    (files) => ok({ files }),
    (error: unknown) =>
      failed({
        code: commandErrorCodes.readFailed,
        message: `The migrations could not be read${describeFileFault(error)}.`
      })
  );

  if (!read.ok) {
    return read;
  }

  const migrations: MigrationFile[] = [];
  const misnamed: string[] = [];

  for (const { base, checksum, file, name } of read.files) {
    if (name === null) {
      misnamed.push(base);
    } else {
      migrations.push({ checksum, file, name });
    }
  }

  // Left out in silence, a misnamed file would look applied.
  return misnamed.length > 0
    ? failed({
        code: commandErrorCodes.invalidName,
        message: `Not named as a migration, {timestamp}_{name}.ts: ${misnamed.toSorted().join(", ")}.`
      })
    : ok({ migrations: migrations.toSorted(compareMigrationNames) });
};
