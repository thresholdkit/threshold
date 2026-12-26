import {
  type FailureOutput,
  type Nullable,
  type SuccessOutput,
  nook,
  ok,
  toSafeListener
} from "@thresholdkit/utilities";
import { readFile } from "node:fs/promises";
import { P, match } from "ts-pattern";

import type { SettingName } from "./settingNames";

import { type SecretLocation, secretOrigins } from "./secretLocation";

export type SecretFailure<Key extends string = string> = { error: Error; key: Key; setting: SettingName };

export type Secrets<Key extends string = string> = {
  // pg asks for the password for each new connection, so a changed file is in use with the next one.
  get: (key: Key) => Promise<string>;
};

export type SecretsResult<Key extends string> =
  | SuccessOutput<{ secrets: Secrets<Key> }>
  | FailureOutput<{ missing: readonly SecretFailure<Key>[] }>;

// An editor or a mounted secret ends the file with a newline, which is not part of the secret.
const FINAL_NEWLINE = /\r?\n$/;

const readSecretFile = async (path: string): Promise<string> => {
  const content = await readFile(path, "utf8");
  const value = content.replace(FINAL_NEWLINE, "");

  if (value === "") {
    throw new Error(`${path} is empty`);
  }

  return value;
};

type SecretReader = () => Promise<string>;

const createFileSecret = ({
  onReadError,
  path
}: {
  onReadError: (error: Error) => void;
  path: string;
}): SecretReader => {
  let last: Nullable<string> = null;

  return async () => {
    try {
      last = await readSecretFile(path);
    } catch (error) {
      if (last === null) {
        throw error;
      }
      onReadError(error as Error);
    }

    return last;
  };
};

// The environment cannot change while the process runs, so it is never read again.
const createEnvironmentSecret =
  (value: string): SecretReader =>
  async () =>
    value;

// Reads every secret once, so that a missing one stops the start and not a later connection.
export const createSecrets = async <Key extends string>({
  locations,
  onReadError
}: {
  locations: Readonly<Record<Key, SecretLocation>>;
  // Told about a file that could not be read again. The last value stays in use.
  onReadError: (failure: SecretFailure<Key>) => void;
}): Promise<SecretsResult<Key>> => {
  const report = toSafeListener(onReadError);
  const entries = (Object.entries(locations) as [Key, SecretLocation][]).map(([key, location]) => ({
    key,
    read: match(location)
      .returnType<SecretReader>()
      .with({ from: secretOrigins.environment, value: P.select() }, createEnvironmentSecret)
      .with({ from: secretOrigins.file }, ({ path, setting }) =>
        createFileSecret({ onReadError: (error) => report({ error, key, setting }), path })
      )
      .exhaustive(),
    setting: location.setting
  }));

  const firstReads = await Promise.allSettled(entries.map(({ read }) => read()));
  const missing = entries.flatMap(({ key, setting }, index) => {
    const first = firstReads[index];

    return first?.status === "rejected" ? [{ error: first.reason as Error, key, setting }] : [];
  });

  if (missing.length > 0) {
    return nook({ missing });
  }

  const readers = new Map(entries.map(({ key, read }) => [key, read]));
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
