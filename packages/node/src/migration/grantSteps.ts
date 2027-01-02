import type { Op } from "@thresholdkit/migration-protocol";
import type { Refused } from "@thresholdkit/utilities";

import { opDefinitions, opNames } from "@thresholdkit/domain";

import type { CheckedDefinition, DefinedGrant, GrantDefinitionInput } from "./grantDefinitionInput";
import type { IsGrantName, LiteralKey } from "./literalKey";
import type { GrantEntry } from "./migrationCatalog";

type Recorded<Value> = Value extends (infer Item)[]
  ? ReadonlyArray<Item>
  : Value extends object
    ? { readonly [Field in keyof Value]: Recorded<Value[Field]> }
    : Value;

/** An operation of the protocol as a migration file writes it, read-only to its options. */
export type RecordedOp = Recorded<Op>;

/** The key of what a change holds. It is not exported from the package. */
export const changeContent: unique symbol = Symbol("threshold.change");

/** The one change of a step: it leads from the catalog `Before` to the catalog `After`. */
export type Change<Before extends GrantEntry, After extends GrantEntry> = {
  // Both parameters are in a function both ways, so no change passes for another: a step cannot branch into two
  // catalogs, and cannot return a change that an earlier step made.
  readonly [changeContent]: Readonly<{ catalogs?: (entries: [Before, After]) => [Before, After]; op: RecordedOp }>;
};

type FreeKey<Entries extends GrantEntry, Key extends string> =
  LiteralKey<Key> extends Key
    ? IsGrantName<Key> extends true
      ? Key extends Entries["key"]
        ? Refused<`The catalog already has a grant "${Key}"`>
        : Key
      : Refused<`The key "${Key}" takes only letters, digits and . _ : -`>
    : LiteralKey<Key>;

type Renamed<Entry extends GrantEntry, From extends string, To extends string> =
  Entry extends GrantEntry<From> ? GrantEntry<To, Entry["grant"]> : Entry;

export type GrantSteps<Entries extends GrantEntry> = Readonly<{
  /** Creates a grant. Its type and value type never change afterwards. */
  create: <const Key extends string, const Input extends GrantDefinitionInput>(
    key: FreeKey<Entries, Key> & Key,
    definition: CheckedDefinition<Input> & Input
  ) => Change<Entries, Entries | GrantEntry<Key, DefinedGrant<Input>>>;
  /** Changes the key of a grant. It stays the same grant, and the old key is free again. */
  rename: <const From extends Entries["key"], const To extends string>(
    from: From & LiteralKey<From>,
    to: FreeKey<Entries, To> & To
  ) => Change<Entries, Renamed<Entries, From, To>>;
}>;

const toChange = (op: RecordedOp) => ({ [changeContent]: { op } });

// Only records what is asked. The types check it here, and the server when it is applied.
export const grantSteps = {
  create: (key: string, { description, ...spec }: GrantDefinitionInput) =>
    toChange({ definition: opDefinitions.grant, description, key, op: opNames.grant.create, spec }),
  rename: (from: string, to: string) =>
    toChange({ definition: opDefinitions.grant, from, op: opNames.grant.rename, to })
};
