import type { CatalogGrant } from "@thresholdkit/migration-protocol";
import type { Nullable, ReadonlyList } from "@thresholdkit/utilities";

type ReadonlyGrant<Grant> = Grant extends CatalogGrant
  ? { readonly [Field in keyof Grant]: Grant[Field] extends (infer Item)[] ? ReadonlyList<Item> : Grant[Field] }
  : never;

export type StructureGrant = ReadonlyGrant<CatalogGrant>;

export type Structure = Readonly<{
  version: Nullable<number>;
  grants: Readonly<Record<string, StructureGrant>>;
}>;
