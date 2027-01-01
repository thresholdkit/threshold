// Where a secret is kept. `read` takes a place of the storage's own kind, such as the value itself or a path.
export type SecretStorage<Place> = {
  // A value that cannot change while the process runs is read once, at the start.
  isStatic: boolean;
  name: string;
  // Rejects when the place gives no value now.
  read: (place: Place) => Promise<{ value: string }>;
};

// Gives the storage back with its exact type, so that its name, whether it is static and the type of its place are kept.
export const defineSecretStorage = <const Storage extends SecretStorage<never>>(storage: Storage): Storage => storage;
