import { nook, ok } from "@thresholdkit/utilities";

import { type CommandHandler, type ReadCommand, catalogReadErrorCodes } from "../runtime/engineCommand";
import { hasVersion, readHead } from "./catalogQueries";

const VERSION_NOT_FOUND_MESSAGE = "The catalog version was not found";

// Stand-in until the catalog model is read: every model map is empty.
export const emptyCatalogRead: CommandHandler<ReadCommand> = async ({ command, tx }) => {
  const emptyModel = { grants: {}, limits: {}, namespaces: {}, plans: {} };

  if (command.version === null) {
    return ok({ catalog: { ...emptyModel, version: await readHead(tx) } });
  }

  if (!(await hasVersion({ tx, version: command.version }))) {
    return nook({ code: catalogReadErrorCodes.versionNotFound, message: VERSION_NOT_FOUND_MESSAGE });
  }

  return ok({ catalog: { ...emptyModel, version: command.version } });
};
