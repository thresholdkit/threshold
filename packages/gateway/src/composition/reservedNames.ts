import type { UnionOf } from "@thresholdkit/utilities";

// Names of the built-in routes and actions, which no module may take. Internal to the package: the root entry does not re-export this file.
export const reservedName = {
  access: "access",
  bindings: "bindings",
  catalog: "catalog",
  keys: "keys",
  migrations: "migrations",
  ownership: "ownership",
  roles: "roles"
} as const;

export type ReservedName = UnionOf<typeof reservedName>;

// A Set, so a name such as "constructor" is never found on Object.prototype.
export const reservedNames: ReadonlySet<string> = new Set(Object.values(reservedName));
