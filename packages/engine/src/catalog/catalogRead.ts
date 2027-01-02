import { nook, ok } from "@thresholdkit/utilities";

import {
  type CommandHandler,
  type ReadCommand,
  catalogReadErrorCodes,
  FIRST_CATALOG_VERSION
} from "../runtime/engineCommand";
import { hasVersion, readHead } from "./catalogQueries";
import { type CatalogModel, readCatalogModel } from "./readCatalogModel";

const VERSION_NOT_FOUND_MESSAGE = "The catalog version was not found";
// The version column is a 32-bit integer. PostgreSQL fails on a number that it cannot hold, so none reaches a query.
const LAST_VERSION = 2_147_483_647;

const emptyModel: CatalogModel = { grants: {}, limits: {}, namespaces: {}, plans: {} };

const isCatalogVersion = (version: number) =>
  Number.isInteger(version) && version >= FIRST_CATALOG_VERSION && version <= LAST_VERSION;

export const catalogRead: CommandHandler<ReadCommand> = async ({ command, tx }) => {
  if (command.version === null) {
    const head = await readHead(tx);
    const model = head === null ? emptyModel : await readCatalogModel({ tx, version: head });

    return ok({ catalog: { ...model, version: head } });
  }

  if (!isCatalogVersion(command.version) || !(await hasVersion({ tx, version: command.version }))) {
    return nook({ code: catalogReadErrorCodes.versionNotFound, message: VERSION_NOT_FOUND_MESSAGE });
  }

  const model = await readCatalogModel({ tx, version: command.version });

  return ok({ catalog: { ...model, version: command.version } });
};
