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

export const defineComponentDescriptor = (descriptor: ComponentDescriptor): ComponentDescriptor => descriptor;
