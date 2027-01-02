import { MAX_MIGRATION_NAME_LENGTH } from "@thresholdkit/domain";

const EXTENSION = ".ts";
const GIVEN_NAME = /^[a-zA-Z\d]+(?:[_-][a-zA-Z\d]+)*$/;
const FULL_NAME = /^\d+_[a-zA-Z\d]+(?:[_-][a-zA-Z\d]+)*$/;

const fits = ({ name, pattern }: { name: string; pattern: RegExp }) =>
  pattern.test(name) && name.length <= MAX_MIGRATION_NAME_LENGTH;

// The name that a migration is applied under, which is its file without the extension. Null for a wrong name.
export const nameMigration = ({ given, now }: { given: string; now: number }) => {
  const name = `${now}_${given}`;

  return GIVEN_NAME.test(given) && fits({ name, pattern: FULL_NAME }) ? name : null;
};

export const fileOfMigration = (name: string) => `${name}${EXTENSION}`;

export const isTypeScript = (file: string) => file.endsWith(EXTENSION);

// Null for a file that is not named as a migration.
export const migrationOfFile = (file: string) => {
  const name = file.slice(0, -EXTENSION.length);

  return fits({ name, pattern: FULL_NAME }) ? name : null;
};
