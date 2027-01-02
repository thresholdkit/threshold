import { opSchema } from "@thresholdkit/migration-protocol";
import { ok } from "@thresholdkit/utilities";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { z } from "zod";

import { commandErrorCodes, failed } from "./commandFailure";
import { checksumOf, type MigrationFile } from "./readMigrationFiles";

// Not `instanceof` or a symbol: a project can have two copies of the package.
const migrationSchema = z.object({
  build: z.custom<() => unknown>((value) => typeof value === "function")
});

const opsSchema = z.array(opSchema);

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "it threw no error");

const describeIssue = ({ message, path }: z.core.$ZodIssue) => {
  const [index, ...field] = path;

  return typeof index === "number"
    ? `step ${index + 1} is not valid${field.length > 0 ? ` at ${field.join(".")}` : ""}: ${message}`
    : `it does not return its steps: ${message}`;
};

// Runs a migration file and returns its operations. Nothing is sent.
export const loadMigration = async ({ checksum, file, name }: MigrationFile) => {
  const invalid = (reason: string) =>
    failed({
      code: commandErrorCodes.invalidMigration,
      message: `The migration ${name} could not be loaded: ${reason}`
    });

  try {
    // Node.js strips the types itself, and keeps a module for as long as its URL is the same.
    const url = `${pathToFileURL(file).href}?checksum=${checksum}`;
    const loaded: { default?: unknown } = await import(/* @vite-ignore */ url);

    // The import reads the file after it was hashed. An edit between the two would be applied, and recorded for good
    // under the checksum of the content before it.
    if (checksumOf(await readFile(file, "utf8")) !== checksum) {
      return invalid("it changed while the command read it: run the command again.");
    }

    const exported = migrationSchema.safeParse(loaded.default);

    if (!exported.success) {
      return invalid("it does not export one: write `export default defineMigration(...)`.");
    }

    const ops = opsSchema.safeParse(exported.data.build());

    return ops.success ? ok({ ops: ops.data }) : invalid(ops.error.issues.map(describeIssue).join("; "));
  } catch (error) {
    return invalid(messageOf(error));
  }
};
