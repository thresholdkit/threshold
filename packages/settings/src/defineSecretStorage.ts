import type { FailureOutput, SuccessOutput } from "@thresholdkit/utilities";

// What a read gives: the value, or a message that says why there is none. Made with `ok()` and `nook()`.
export type SecretRead = SuccessOutput<{ value: string }> | FailureOutput<{ message: string }>;

// Where a secret is kept. `read` takes a place of the storage's own kind, such as the value itself or a path. It
// returns a `SecretRead` and does not throw: a throw is a bug in the storage, and it is not caught.
export type SecretStorage<Place> = {
  // A value that cannot change while the process runs is read once, at the start.
  isStatic: boolean;
  name: string;
  read: (place: Place) => Promise<SecretRead>;
};

// Gives the storage back with its exact type, so that its name, whether it is static and the type of its place are kept.
export const defineSecretStorage = <const Storage extends SecretStorage<never>>(storage: Storage): Storage => storage;
