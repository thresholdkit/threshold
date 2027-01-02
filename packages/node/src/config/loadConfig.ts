import { ok } from "@thresholdkit/utilities";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";

import type { ThresholdConfig } from "./defineConfig";

import { commandErrorCodes, failed } from "../command/commandFailure";

const CONFIG_FILE = "threshold.config.ts";

const configSchema = z.strictObject({
  host: z.string().optional(),
  key: z.string().optional(),
  structureFile: z.string().min(1).optional(),
  target: z.string().optional()
}) satisfies z.ZodType<ThresholdConfig>;

// The error of a config can quote the file or a value, and with it the key. Only what names its kind is kept.
const errorCodeSchema = z.object({ code: z.string().regex(/^[A-Z][A-Z\d_]*$/) });
const errorNameSchema = z.object({ name: z.string().regex(/^[A-Za-z]{0,40}Error$/) });

const kindOf = (error: unknown) => {
  const code = errorCodeSchema.safeParse(error);

  if (code.success) {
    return ` (${code.data.code})`;
  }

  const name = errorNameSchema.safeParse(error);

  return name.success ? ` (${name.data.name})` : "";
};

const invalidConfig = (message: string) =>
  failed({ code: commandErrorCodes.invalidConfig, message: `${CONFIG_FILE} ${message}` });

// Names the settings that are wrong, never what they hold.
const describeIssue = (issue: z.core.$ZodIssue) => {
  if (issue.code === "unrecognized_keys") {
    return `has unknown settings: ${issue.keys.map((key) => JSON.stringify(key)).join(", ")}.`;
  }

  const [setting] = issue.path;

  return setting === undefined
    ? "does not export a config: write `export default defineConfig({ ... })`."
    : `has a wrong value for the setting \`${String(setting)}\`: it takes a text that is not empty.`;
};

// Apart from the load, so that a refusal of the schema is not taken for an error of the config.
const importConfig = async (file: string) => {
  try {
    // Node strips the types itself.
    const loaded: { default?: unknown } = await import(/* @vite-ignore */ pathToFileURL(file).href);

    return ok({ exported: loaded.default });
  } catch (error) {
    return invalidConfig(
      `could not be loaded${kindOf(error)}. The error is not printed, as it can hold the key: \`node ${CONFIG_FILE}\` shows it.`
    );
  }
};

// The config of the directory, which is empty where there is no file.
export const loadConfig = async (directory: string) => {
  const file = join(directory, CONFIG_FILE);

  if (!existsSync(file)) {
    const none: ThresholdConfig = {};

    return ok({ config: none });
  }

  const imported = await importConfig(file);

  if (!imported.ok) {
    return imported;
  }

  const config = configSchema.safeParse(imported.exported);

  return config.success
    ? ok({ config: config.data })
    : invalidConfig(config.error.issues.map(describeIssue).join(" It "));
};
