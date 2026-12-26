import type { Nullable } from "@thresholdkit/utilities";

import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";

import type { Environment } from "./readConfig";

import { errorCode } from "../shared/errorCode";

// The settings of a file in the format of `node --env-file`, or null when there is no file.
export const readSettingsFile = async (path: string): Promise<Nullable<Environment>> => {
  try {
    return parseEnv(await readFile(path, "utf8"));
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return null;
    }

    throw error;
  }
};
