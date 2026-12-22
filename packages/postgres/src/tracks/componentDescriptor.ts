import type { UnionOf } from "@thresholdkit/utilities";
import type { MigrationProvider } from "kysely/migration";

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
};

export const defineComponentDescriptor = (descriptor: ComponentDescriptor): ComponentDescriptor => descriptor;
