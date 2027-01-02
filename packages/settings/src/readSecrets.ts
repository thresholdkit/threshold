import {
  type FailureOutput,
  type SuccessOutput,
  nook,
  ok,
  toSafeListener,
  type ReadonlyList
} from "@thresholdkit/utilities";

import type { SecretLocation } from "./defineSecretLocation";
import type { SettingName } from "./settingNames";

export type SecretFailure<Key extends string = string> = { key: Key; message: string; setting: SettingName };

export type Secrets<Key extends string = string> = {
  // pg asks for the password for each new connection, so a changed file is in use with the next one.
  get: (key: Key) => Promise<string>;
};

export type SecretsResult<Key extends string> =
  | SuccessOutput<{ secrets: Secrets<Key> }>
  | FailureOutput<{ missing: ReadonlyList<SecretFailure<Key>> }>;

type Reader = () => Promise<string>;

// A static value is kept. Any other is read again on each `get`; a read that fails keeps the last value and is reported.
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
    const read = await location.read();

    if (read.ok) {
      last = read.value;
    } else {
      report({ key, message: read.message, setting: location.setting });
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
  const read = await location.read();

  if (!read.ok) {
    return nook({ failure: { key, message: read.message, setting: location.setting } });
  }

  return ok({ key, read: createReader({ first: read.value, key, location, report }) });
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

  // Every key of `locations` has a reader, since none is missing: the only cast is the one that says so.
  const readers = Object.fromEntries(
    firstReads.flatMap((read) => (read.ok ? [[read.key, read.read] as const] : []))
  ) as Record<Key, Reader>;
  const secrets: Secrets<Key> = { get: (key) => readers[key]() };

  return ok({ secrets });
};
