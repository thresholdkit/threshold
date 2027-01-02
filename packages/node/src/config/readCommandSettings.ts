import { ok } from "@thresholdkit/utilities";
import { resolve } from "node:path";

import { commandErrorCodes, failed } from "../command/commandFailure";
import { loadConfig } from "./loadConfig";

const DEFAULT_STRUCTURE_FILE = "src/threshold/structure.ts";
const variables = { host: "THRESHOLD_HOST", key: "THRESHOLD_KEY", target: "THRESHOLD_TARGET" } as const;

export type Environment = Readonly<Record<string, string | undefined>>;

const describeMissing = (setting: "host" | "key") =>
  `The setting \`${setting}\` is missing: set \`${setting}\` in threshold.config.ts or ${variables[setting]} in the environment.`;

// Each setting from the config of the directory, and where that leaves it out, from the environment.
export const readCommandSettings = async ({ directory, env }: { directory: string; env: Environment }) => {
  const loaded = await loadConfig(directory);

  if (!loaded.ok) {
    return loaded;
  }

  const { config } = loaded;
  // An empty variable gives nothing, as a variable that is not set.
  const host = config.host ?? (env[variables.host] || undefined);
  const key = config.key ?? (env[variables.key] || undefined);

  if (host === undefined || key === undefined) {
    const missing = [
      ...(host === undefined ? [describeMissing("host")] : []),
      ...(key === undefined ? [describeMissing("key")] : [])
    ];

    return failed({ code: commandErrorCodes.missingSetting, message: missing.join(" ") });
  }

  return ok({
    given: { host, key, target: config.target ?? (env[variables.target] || undefined) },
    structureFile: resolve(directory, config.structureFile ?? DEFAULT_STRUCTURE_FILE)
  });
};
