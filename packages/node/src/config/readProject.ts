import { ok } from "@thresholdkit/utilities";
import { basename, dirname, join, resolve } from "node:path";

import { commandErrorCodes, failed } from "../command/commandFailure";
import { CATALOG_FILE } from "../command/renderCatalog";
import { loadConfig } from "./loadConfig";

const DEFAULT_STRUCTURE_FILE = "src/threshold/structure.ts";
const MIGRATIONS_FOLDER = "migrations";

// The config of the directory, and where the files of the command are. The migrations are beside the structure.
export const readProject = async (directory: string) => {
  const loaded = await loadConfig(directory);

  if (!loaded.ok) {
    return loaded;
  }

  const { config } = loaded;
  const structureFile = resolve(directory, config.structureFile ?? DEFAULT_STRUCTURE_FILE);

  // Refused here, before a command writes anything: the typing would replace the structure.
  if (basename(structureFile) === CATALOG_FILE) {
    return failed({
      code: commandErrorCodes.invalidConfig,
      message: `threshold.config.ts names the \`structureFile\` ${CATALOG_FILE}, but \`generate\` writes a ${CATALOG_FILE} itself. Give it another name.`
    });
  }

  return ok({ config, migrationsFolder: join(dirname(structureFile), MIGRATIONS_FOLDER), structureFile });
};
