import {
  type FailureOutput,
  type Nullable,
  type SuccessOutput,
  nook,
  ok,
  type ReadonlyList
} from "@thresholdkit/utilities";
import { z } from "zod";

import type { ConfigProblem, Environment } from "./readConfig";

import { type SecretLocation, defineSecretLocation } from "./defineSecretLocation";
import { readSecrets } from "./readSecrets";
import { fileStorage, valueStorage } from "./secretStorages";
import { settingNames } from "./settingNames";
import { withSource } from "./withSource";

const hashSchema = z.string().regex(/^[\da-f]{64}$/iu, { error: "must be the SHA-256 of a key, as 64 hex digits" });

// Where the hash of the seed key is. Like a password, it is held as a secret, or read from a file.
export const seedKeySchema = z
  .object({
    [settingNames.seedKeyHash]: hashSchema.transform((value): SecretLocation =>
      defineSecretLocation({ place: value, setting: settingNames.seedKeyHash, storage: valueStorage })
    ),
    [settingNames.seedKeyHashFile]: z
      .string()
      .transform((path): SecretLocation =>
        defineSecretLocation({ place: path, setting: settingNames.seedKeyHashFile, storage: fileStorage })
      )
  })
  .partial();

export const seedKeySettings = seedKeySchema.keyof().options;

export const oneSeedKey: ConfigProblem = {
  message: `set the hash in exactly one of ${seedKeySettings.join(", ")}`,
  setting: settingNames.seedKeyHash
};

// Where the strongest source that says something about the hash has it, whichever of the two settings it uses, and the
// place of that source among the sources. A value of a weaker source is replaced, so it is no problem.
export const readSeedKeyLocation = (
  sources: readonly Environment[],
  { sourceNames = [] }: { sourceNames?: ReadonlyList<string> } = {}
):
  | SuccessOutput<{ location: SecretLocation | undefined; source: number }>
  | FailureOutput<{ problems: ReadonlyList<ConfigProblem> }> => {
  const given = sources.map((source) =>
    Object.fromEntries(seedKeySettings.flatMap((name) => (source[name] ? [[name, source[name]]] : [])))
  );
  const strongest = given.findIndex((values) => Object.keys(values).length > 0);
  const read = seedKeySchema.safeParse(given[strongest] ?? {});
  const named = ({ message, setting }: ConfigProblem) => ({
    message: withSource({ sourceName: sourceNames[strongest], text: message }),
    setting
  });

  if (!read.success) {
    return nook({
      problems: read.error.issues.map(({ message, path }) => named({ message, setting: String(path[0]) }))
    });
  }

  const [location, second] = Object.values(read.data);

  return second === undefined ? ok({ location, source: strongest }) : nook({ problems: [named(oneSeedKey)] });
};

// The bytes of the hash at `location`, or null without one. A value that is refused is not repeated.
export const readSeedKeyHash = async (
  location: SecretLocation | undefined
): Promise<SuccessOutput<{ seedKeyHash: Nullable<Buffer> }> | FailureOutput<{ problem: ConfigProblem }>> => {
  if (location === undefined) {
    return ok({ seedKeyHash: null });
  }

  const { setting } = location;
  const read = await readSecrets({ locations: { [setting]: location }, onReadError: () => undefined });

  if (!read.ok) {
    return nook({ problem: { message: read.missing.map(({ message }) => message).join(", "), setting } });
  }

  const value = hashSchema.safeParse(await read.secrets.get(setting));

  return value.success
    ? ok({ seedKeyHash: Buffer.from(value.data, "hex") })
    : nook({ problem: { message: value.error.issues.map(({ message }) => message).join(", "), setting } });
};
