import type { StructureGrant } from "../structure/structure";

type Keyed<Grant, Key extends string> = Grant extends StructureGrant
  ? { readonly [Field in keyof Grant | "key"]: Field extends keyof Grant ? Grant[Field] : Key }
  : never;

/** A grant as the server has it. */
export type GrantDefinition = Keyed<StructureGrant, string>;

// A lookup and not `Extract` with the definition's type: under a generic type, TypeScript keeps every member of that.
type GrantByType = {
  [Type in StructureGrant["type"]]: Extract<StructureGrant, Readonly<{ type: Type }>>;
};

// The type of a grant, and the value type of a number, are what the structure fixes: a server that differs fails the
// read. Bounds and options are the server's.
export type ReferenceDefinition<
  Key extends string,
  Definition extends StructureGrant
> = Definition extends StructureGrant
  ? Keyed<
      GrantByType[Definition["type"]] &
        (Definition extends Readonly<{ valueType: infer ValueType }> ? Readonly<{ valueType: ValueType }> : unknown),
      Key
    >
  : never;
