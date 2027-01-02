import type { ReadonlyList } from "@thresholdkit/utilities";

import { type GrantType, grantTypes } from "@thresholdkit/domain";
import { match } from "ts-pattern";

import type { StructureGrant } from "../structure/structure";

import { type Condition, type Conditions, defineBooleanCondition, type operators } from "./conditions";
import { type Comparison, type NumberBuilder, numberConditions } from "./numberBuilder";
import {
  type Choice,
  type EnumBuilder,
  type EnumSetBuilder,
  enumConditions,
  enumSetConditions
} from "./optionBuilders";

type OptionOf<Definition> = Definition extends { readonly options: ReadonlyList<infer Option extends string> }
  ? Option
  : never;

// Refuses a map that leaves out a type of grant. Its keys come from `grantTypes`, so that it cannot invent one.
type ForEveryGrantType<ByType extends Record<GrantType, unknown>> = Readonly<ByType>;

// A boolean has no builders: its reference is the condition.
type ConditionsByType<Option extends string> = ForEveryGrantType<{
  [grantTypes.boolean]: Condition;
  [grantTypes.enum]: Conditions<typeof operators.is, Choice<Option, EnumBuilder<Option>>>;
  [grantTypes.enumSet]: Conditions<typeof operators.includes, Choice<Option, EnumSetBuilder<Option>>>;
  [grantTypes.number]: Conditions<typeof operators.is, (q: NumberBuilder) => Comparison>;
}>;

export type GrantReference<Key extends string, Definition extends StructureGrant> = Definition extends StructureGrant
  ? Readonly<{ key: Key; type: Definition["type"] }> & ConditionsByType<OptionOf<Definition>>[Definition["type"]]
  : never;

// The overload carries the narrowing: TypeScript cannot follow it through a `match` on a generic definition.
export function defineGrantReference<Key extends string, Definition extends StructureGrant>(params: {
  key: Key;
  definition: Definition;
}): GrantReference<Key, Definition>;
export function defineGrantReference({ key, definition }: { key: string; definition: StructureGrant }) {
  return match(definition)
    .returnType<GrantReference<string, StructureGrant>>()
    .with({ type: grantTypes.boolean }, () => ({ key, type: grantTypes.boolean, ...defineBooleanCondition(key) }))
    .with({ type: grantTypes.number }, (grant) => ({
      key,
      type: grantTypes.number,
      ...numberConditions({ grant, key })
    }))
    .with({ type: grantTypes.enum }, (grant) => ({ key, type: grantTypes.enum, ...enumConditions({ grant, key }) }))
    .with({ type: grantTypes.enumSet }, (grant) => ({
      key,
      type: grantTypes.enumSet,
      ...enumSetConditions({ grant, key })
    }))
    .exhaustive();
}
