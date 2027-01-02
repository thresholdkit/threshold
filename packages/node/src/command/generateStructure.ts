import { ok } from "@thresholdkit/utilities";
import { relative } from "node:path";

import type { StructureGrant } from "../structure/structure";

import { requestCatalog } from "../catalog/requestCatalog";
import { readSettings } from "../client/readSettings";
import { thresholdErrorCodes } from "../client/thresholdError";
import { type Environment, readCommandSettings } from "../config/readCommandSettings";
import { renderStructure } from "../structure/renderStructure";
import { askServer } from "./askServer";
import { commandErrorCodes, failed } from "./commandFailure";
import { countOf } from "./countOf";
import { generateCatalog, hasTypingFiles } from "./generateCatalog";
import { readMigrationFiles } from "./readMigrationFiles";
import { replaceFile } from "./replaceFile";

// Writes the structure of the grants that the server has, then, where there are migration files, what types the
// pending ones. Typing that it wrote before is written anew without them too, as it still lists the removed files.
// The last line or the failure is returned, and a line before it goes to `report`.
export const generateStructure = async ({
  directory,
  env,
  report
}: {
  directory: string;
  env: Environment;
  report: (line: string) => void;
}) => {
  const settings = await readCommandSettings({ directory, env });

  if (!settings.ok) {
    return settings;
  }

  const { given, migrationsFolder, structureFile } = settings;
  const asked = await askServer(async () => requestCatalog(readSettings(given)));

  if (!asked.ok) {
    return asked;
  }

  const { grants, requestId, version } = asked.answer;
  // Nothing that the server sends may carry the key into the output or the file.
  const redact = (text: string) => text.replaceAll(given.key, "[key]");
  const known: [string, StructureGrant][] = [];
  const unreadable: string[] = [];

  for (const [key, grant] of grants) {
    if (grant === null) {
      unreadable.push(redact(JSON.stringify(key)));
    } else {
      known.push([key, grant]);
    }
  }

  if (unreadable.length > 0) {
    return failed({
      code: commandErrorCodes.unreadableGrant,
      message: `This version cannot read every grant: ${unreadable.join(", ")}. Update @thresholdkit/node.`,
      requestId
    });
  }

  const catalog = { grants: Object.fromEntries(known), version };
  const content = renderStructure(catalog);
  const path = redact(relative(directory, structureFile));

  if (content.includes(given.key)) {
    return failed({
      code: thresholdErrorCodes.invalidResponse,
      message: `The catalog of the server quotes the key, so ${path} is not written.`,
      requestId
    });
  }

  const written = await replaceFile({ content, file: structureFile });

  if (!written.ok) {
    return failed({
      code: commandErrorCodes.writeFailed,
      message: `${path} could not be written${written.reason}.`,
      requestId
    });
  }

  const summary = `catalog version ${version ?? "none"}, ${countOf({ count: known.length, noun: "grant" })}`;
  const line = written.isWritten ? `Wrote ${path}: ${summary}.` : `${path} is up to date: ${summary}.`;
  const read = await readMigrationFiles(migrationsFolder);

  if (read.ok && read.migrations.length === 0 && !(await hasTypingFiles(structureFile))) {
    return ok({ line });
  }

  // The structure is written, whatever becomes of the rest.
  report(line);

  return read.ok ? generateCatalog({ catalog, directory, files: read.migrations, given, structureFile }) : read;
};
