import type { UnionOf } from "@thresholdkit/utilities";

// Internal to the package: the root entry does not re-export this file.

// The prefixes of the built-in actions and commands, which no action of a module may have.
export const reservedPrefix = {
  access: "access",
  bindings: "bindings",
  catalog: "catalog",
  keys: "keys",
  migrations: "migrations",
  ownership: "ownership",
  roles: "roles"
} as const;

export type ReservedPrefix = UnionOf<typeof reservedPrefix>;

// A Set, so a name such as "constructor" is never found on Object.prototype.
export const reservedPrefixes: ReadonlySet<string> = new Set(Object.values(reservedPrefix));
