import { ok } from "@thresholdkit/utilities";
import { dirname, join, resolve } from "node:path";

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

  return ok({ config, migrationsFolder: join(dirname(structureFile), MIGRATIONS_FOLDER), structureFile });
};
