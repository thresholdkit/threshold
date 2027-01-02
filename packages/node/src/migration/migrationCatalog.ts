import type { StructureGrant } from "../structure/structure";

/** What a migration starts from and ends with: the definitions of a catalog, by key. */
export type MigrationCatalog = Readonly<{
  grants: Readonly<Record<string, StructureGrant>>;
}>;

/** A catalog that holds nothing, which the first migration starts from. */
export type EmptyCatalog = Readonly<{ grants: Record<never, never> }>;

/**
 * One grant of the catalog. Between the steps the catalog is the union of its entries: as an object, the type of each
 * step would hold that of the step before, and TypeScript gives up after about 50.
 */
// eslint-disable-next-line typescript/consistent-type-definitions -- a file of 250 steps is checked a third faster
export interface GrantEntry<Key extends string = string, Grant extends StructureGrant = StructureGrant> {
  readonly grant: Grant;
  readonly key: Key;
}

// Only in types, never at runtime. A catalog carries the entries it was made from: deriving them again from `grants`
// nests each file's catalog in the one before, and TypeScript gives up at about 25 files. A string key, not a symbol:
// declaration files cannot name a symbol that a migration file exports (TS4023). Required, so a plain catalog does not match.
const entriesKey = "threshold.entries";

// A key written as a number, `{ 123: ... }`, is the text "123".
export type EntriesOf<Catalog extends MigrationCatalog> = Catalog extends {
  readonly [entriesKey]: infer Entries extends GrantEntry;
}
  ? Entries
  : {
      [Key in keyof Catalog["grants"] & (string | number)]: GrantEntry<`${Key}`, Catalog["grants"][Key]>;
    }[keyof Catalog["grants"] & (string | number)];

export type CatalogOf<Entries extends GrantEntry> = Readonly<{
  grants: { readonly [Entry in Entries as Entry["key"]]: Entry["grant"] };
  [entriesKey]: Entries;
}>;
