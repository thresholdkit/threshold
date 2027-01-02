import type { UnionOf, ReadonlyList } from "@thresholdkit/utilities";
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
  // By table, the columns that the server's login may update. A table not named here may be updated whole, and an empty
  // list allows no update, nor a locking read such as `for update`.
  updatableColumns?: Readonly<Record<string, ReadonlyList<string>>>;
};

/** A descriptor whose name, schema and tenancy are known to the types. */
export type DeclaredComponent<Name extends string, Schema extends string, Tenancy extends ComponentTenancy> = Readonly<{
  name: Name;
  schema: Schema;
  tenancy: Tenancy;
}> &
  ComponentDescriptor;

// Only the literals are generic. A parameter that is generic as a whole would take a member that nothing declares, such
// as a misspelled policy option, which would then limit nothing.
export const defineComponentDescriptor = <
  const Name extends string,
  const Schema extends string,
  const Tenancy extends ComponentTenancy
>(
  descriptor: DeclaredComponent<Name, Schema, Tenancy>
): DeclaredComponent<Name, Schema, Tenancy> => descriptor;
