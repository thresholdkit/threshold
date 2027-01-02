import { ok } from "@thresholdkit/utilities";
import { relative } from "node:path";

import type { StructureGrant } from "../structure/structure";

import { requestCatalog } from "../catalog/requestCatalog";
import { readSettings } from "../client/readSettings";
import { ThresholdError, thresholdErrorCodes } from "../client/thresholdError";
import { type Environment, readCommandSettings } from "../config/readCommandSettings";
import { renderStructure } from "../structure/renderStructure";
import { commandErrorCodes, failed } from "./commandFailure";
import { writeStructureFile } from "./writeStructureFile";

// The one place where an error of the client becomes a failure of the command.
const readCatalog = async (given: Parameters<typeof readSettings>[0]) => {
  try {
    return ok({ catalog: await requestCatalog(readSettings(given)) });
  } catch (error) {
    if (!(error instanceof ThresholdError)) {
      throw error;
    }

    return failed({ code: error.code, message: error.message, requestId: error.requestId });
  }
};

// Writes the structure of the grants that the server has, and says in one line what it did.
export const generateStructure = async ({ directory, env }: { directory: string; env: Environment }) => {
  const settings = await readCommandSettings({ directory, env });

  if (!settings.ok) {
    return settings;
  }

  const { given, structureFile } = settings;
  const read = await readCatalog(given);

  if (!read.ok) {
    return read;
  }

  const { grants, requestId, version } = read.catalog;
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

  const content = renderStructure({ grants: Object.fromEntries(known), version });
  const path = redact(relative(directory, structureFile));

  if (content.includes(given.key)) {
    return failed({
      code: thresholdErrorCodes.invalidResponse,
      message: `The catalog of the server quotes the key, so ${path} is not written.`,
      requestId
    });
  }

  const written = await writeStructureFile({ content, file: structureFile });

  if (!written.ok) {
    return failed({
      code: commandErrorCodes.writeFailed,
      message: `${path} could not be written${written.reason}.`,
      requestId
    });
  }

  const summary = `catalog version ${version ?? "none"}, ${known.length} ${known.length === 1 ? "grant" : "grants"}`;

  return ok({ line: written.isWritten ? `Wrote ${path}: ${summary}.` : `${path} is up to date: ${summary}.` });
};
