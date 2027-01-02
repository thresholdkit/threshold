import { ok } from "@thresholdkit/utilities";
import { join, relative } from "node:path";

import { readProject } from "../config/readProject";
import { commandErrorCodes, failed } from "./commandFailure";
import { createFile } from "./createFile";
import { fileOfMigration, nameMigration } from "./migrationName";

const renderMigration = (
  name: string
) => `import { defineMigration, type MigrationRunner } from "@thresholdkit/node/migration";

import type { Before } from "../catalog";

export default defineMigration((t: MigrationRunner<Before<"${name}">>) => t);
`;

// Writes a migration without steps. It asks no server.
export const newMigration = async ({ directory, given }: { directory: string; given: string }) => {
  const name = nameMigration({ given, now: Date.now() });

  if (name === null) {
    return failed({
      code: commandErrorCodes.invalidName,
      message: "The name of a migration takes letters and digits, with single _ or - between them, such as `add_sso`."
    });
  }

  const project = await readProject(directory);

  if (!project.ok) {
    return project;
  }

  const file = join(project.migrationsFolder, fileOfMigration(name));
  const path = relative(directory, file);
  const written = await createFile({ content: renderMigration(name), file });

  return written.ok
    ? ok({ line: `Wrote ${path}. Run \`threshold generate\` to type it.` })
    : failed({ code: commandErrorCodes.writeFailed, message: `${path} could not be written${written.reason}.` });
};
