import type { StructureGrant } from "../structure/structure";

export type GrantReference<Key extends string, Definition extends StructureGrant> = Readonly<{
  key: Key;
  type: Definition["type"];
}>;
