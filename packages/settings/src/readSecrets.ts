import { type FailureOutput, type SuccessOutput, nook, ok, toSafeListener } from "@thresholdkit/utilities";

import type { SecretLocation } from "./defineSecretLocation";
import type { SettingName } from "./settingNames";

export type SecretFailure<Key extends string = string> = { error: Error; key: Key; setting: SettingName };

export type Secrets<Key extends string = string> = {
  // pg asks for the password for each new connection, so a changed file is in use with the next one.
  get: (key: Key) => Promise<string>;
};

export type SecretsResult<Key extends string> =
  | SuccessOutput<{ secrets: Secrets<Key> }>
  | FailureOutput<{ missing: readonly SecretFailure<Key>[] }>;

type Reader = () => Promise<string>;

const toError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

// A static value is kept. Any other is read again on each `get`, and a failed read keeps the last value.
const createReader = <Key extends string>({
  first,
  key,
  location,
  report
}: {
  first: string;
  key: Key;
  location: SecretLocation;
  report: (failure: SecretFailure<Key>) => void;
}): Reader => {
  if (location.storage.isStatic) {
    return async () => first;
  }

  let last = first;

  return async () => {
    try {
      const { value } = await location.read();
      last = value;
    } catch (error) {
      report({ error: toError(error), key, setting: location.setting });
    }

    return last;
  };
};

const readFirst = async <Key extends string>({
  key,
  location,
  report
}: {
  key: Key;
  location: SecretLocation;
  report: (failure: SecretFailure<Key>) => void;
}) => {
  try {
    const { value } = await location.read();

    return ok({ key, read: createReader({ first: value, key, location, report }) });
  } catch (error) {
    return nook({ failure: { error: toError(error), key, setting: location.setting } });
  }
};

// Reads every secret once, so that a missing one stops the start and not a later connection.
export const readSecrets = async <Key extends string>({
  locations,
  onReadError
}: {
  locations: Readonly<Record<Key, SecretLocation>>;
  // Told about a value that could not be read again. The last value stays in use.
  onReadError: (failure: SecretFailure<Key>) => void;
}): Promise<SecretsResult<Key>> => {
  const report = toSafeListener(onReadError);
  const entries = Object.entries(locations) as [Key, SecretLocation][];
  const firstReads = await Promise.all(entries.map(([key, location]) => readFirst({ key, location, report })));
  const missing = firstReads.flatMap((read) => (read.ok ? [] : [read.failure]));

  if (missing.length > 0) {
    return nook({ missing });
  }

  const readers = new Map(firstReads.flatMap((read) => (read.ok ? [[read.key, read.read] as const] : [])));
  const secrets: Secrets<Key> = {
    get: async (key) => {
      const read = readers.get(key);

      if (read === undefined) {
        throw new Error(`no secret is named ${key}`);
      }

      return read();
    }
  };

  return ok({ secrets });
};
