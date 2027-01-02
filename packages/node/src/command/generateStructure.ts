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
import { replaceFile } from "./replaceFile";

// Writes the structure of the grants that the server has, and says in one line what it did.
export const generateStructure = async ({ directory, env }: { directory: string; env: Environment }) => {
  const settings = await readCommandSettings({ directory, env });

  if (!settings.ok) {
    return settings;
  }

  const { given, structureFile } = settings;
  const read = await askServer(async () => requestCatalog(readSettings(given)));

  if (!read.ok) {
    return read;
  }

  const { grants, requestId, version } = read.answer;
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

  const written = await replaceFile({ content, file: structureFile });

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
