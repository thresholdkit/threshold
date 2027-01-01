import type { UnionOf } from "@thresholdkit/utilities";
import type { MigrationProvider } from "kysely/migration";

import type { NamedRows } from "../namedRows/namedRowPolicy";

export const componentTenancies = {
  instance: "instance",
  scoped: "scoped"
} as const;

export type ComponentTenancy = UnionOf<typeof componentTenancies>;

export type ComponentDescriptor = {
  // Track name; its ledger tables are `${name}_migrations` and `${name}_migrations_lock`.
  name: string;
  // The schema the track owns; scoped schemas go to reconcile.
  schema: string;
  tenancy: ComponentTenancy;
  provider: MigrationProvider;
  // The row level security that a start expects in a schema. A schema that differs stops the start.
  namedRows?: NamedRows;
};

// A top-level key that ComponentDescriptor does not declare is `never`: a generic argument skips the excess property check.
export const defineComponentDescriptor = <const Descriptor extends ComponentDescriptor>(
  descriptor: Descriptor & Record<Exclude<keyof Descriptor, keyof ComponentDescriptor>, never>
): Descriptor => descriptor;
