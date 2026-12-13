import type { UnionOf } from "@thresholdkit/shared-utilities/types";
import type { MigrationProvider } from "kysely/migration";

export const componentTenancies = {
  instance: "instance",
  scoped: "scoped"
} as const;

// The engine is scoped; the gateway and modules are instance.
export type ComponentTenancy = UnionOf<typeof componentTenancies>;

export type ComponentDescriptor = {
  // Track name; its ledger tables are `${name}_migrations` and `${name}_migrations_lock`.
  name: string;
  // The schema the track owns; scoped schemas go to reconcile.
  schema: string;
  tenancy: ComponentTenancy;
  provider: MigrationProvider;
};
