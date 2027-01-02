import type { StructureGrant } from "../structure/structure";

/** What a migration starts from and ends with: the definitions of a catalog, by key. */
export type MigrationCatalog = Readonly<{
  grants: Readonly<Record<string, StructureGrant>>;
}>;

/** A catalog that holds nothing, which the first migration starts from. */
export type EmptyCatalog = Readonly<{ grants: Record<never, never> }>;

/**
 * One grant of the catalog. Between the steps the catalog is the union of its entries: as an object, the type of each
 * step would hold that of the step before, and TypeScript gives up after about 50. An interface is checked faster than
 * a type alias, which shows in a file with hundreds of steps.
 */
export type GrantEntry<Key extends string = string, Grant extends StructureGrant = StructureGrant> = Readonly<{
  grant: Grant;
  key: Key;
}>;

// A key written as a number, `{ 123: ... }`, is the text "123".
export type EntriesOf<Catalog extends MigrationCatalog> = {
  [Key in keyof Catalog["grants"] & (string | number)]: GrantEntry<`${Key}`, Catalog["grants"][Key]>;
}[keyof Catalog["grants"] & (string | number)];

export type CatalogOf<Entries extends GrantEntry> = Readonly<{
  grants: { readonly [Entry in Entries as Entry["key"]]: Entry["grant"] };
}>;
