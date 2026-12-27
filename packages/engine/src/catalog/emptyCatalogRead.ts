import { nook, ok } from "@thresholdkit/utilities";

import {
  type CommandHandler,
  type ReadCommand,
  catalogReadErrorCodes,
  FIRST_CATALOG_VERSION
} from "../runtime/engineCommand";
import { hasVersion, readHead } from "./catalogQueries";

const VERSION_NOT_FOUND_MESSAGE = "The catalog version was not found";
// The version column is a 32-bit integer. PostgreSQL fails on a number that it cannot hold, so none reaches a query.
const LAST_VERSION = 2_147_483_647;

const isCatalogVersion = (version: number) =>
  Number.isInteger(version) && version >= FIRST_CATALOG_VERSION && version <= LAST_VERSION;

// Stand-in until the catalog model is read: every model map is empty.
export const emptyCatalogRead: CommandHandler<ReadCommand> = async ({ command, tx }) => {
  const emptyModel = { grants: {}, limits: {}, namespaces: {}, plans: {} };

  if (command.version === null) {
    return ok({ catalog: { ...emptyModel, version: await readHead(tx) } });
  }

  if (!isCatalogVersion(command.version) || !(await hasVersion({ tx, version: command.version }))) {
    return nook({ code: catalogReadErrorCodes.versionNotFound, message: VERSION_NOT_FOUND_MESSAGE });
  }

  return ok({ catalog: { ...emptyModel, version: command.version } });
};
