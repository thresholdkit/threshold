import { applyErrorCodes, compareMigrationNames } from "@thresholdkit/domain";
import { ok } from "@thresholdkit/utilities";

import type { Ledger } from "../catalog/requestLedger";
import type { MigrationFile } from "./readMigrationFiles";

import { commandErrorCodes, failed } from "./commandFailure";

const NAMED = 5;

type Given = Readonly<{ files: ReadonlyArray<MigrationFile>; ledger: Ledger }>;

const listNames = (names: ReadonlyArray<string>) => {
  const rest = names.length - NAMED;

  return `${names.slice(0, NAMED).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
};

// The files that the server has not applied, in the order in which they are applied.
export const pendingOf = ({ files, ledger }: Given) => {
  const applied = new Set(ledger.map(({ name }) => name));

  return files.filter(({ name }) => !applied.has(name)).toSorted(compareMigrationNames);
};

// The pending files, and the version of the catalog that the first of them starts from. Refused unless what is
// applied is exactly the start of the files: else they would not tell what the catalog holds.
export const findPending = ({ files, ledger }: Given) => {
  const checksums = new Map(files.map(({ checksum, name }) => [name, checksum]));
  // Asked first, as a renamed file is also out of order.
  const missing = ledger.flatMap(({ name }) => (checksums.has(name) ? [] : [name]));

  if (missing.length > 0) {
    return failed({
      code: commandErrorCodes.migrationMissing,
      message: `Applied on the server, but without a file here: ${listNames(missing)}. Restore each file under its name.`
    });
  }

  const changed = ledger.flatMap(({ checksum, name }) => (checksums.get(name) === checksum ? [] : [name]));

  if (changed.length > 0) {
    return failed({
      code: applyErrorCodes.checksumMismatch,
      message: `Changed after it was applied: ${listNames(changed)}. Restore the applied content, and write the change as a new migration.`
    });
  }

  const pending = pendingOf({ files, ledger });
  // The server lists the oldest first.
  const last = ledger.at(-1);
  const early =
    last === undefined ? [] : pending.flatMap((file) => (compareMigrationNames(file, last) < 0 ? [file.name] : []));

  if (early.length > 0) {
    return failed({
      code: applyErrorCodes.outOfOrder,
      message: `Not applied, but named before the applied ${last?.name}: ${listNames(early)}. Create it again with a later name.`
    });
  }

  return ok({ head: last?.catalogVersion ?? null, pending });
};
