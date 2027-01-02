import type { grantTypes, NumberValueType } from "@thresholdkit/domain";
import type { Refused, Widened } from "@thresholdkit/utilities";

import type { IsGrantName, IsUnion } from "./literalKey";

type Described = Readonly<{
  /** Shown to people. It is not part of the catalog that an app reads. */
  description?: string;
}>;

type Choice = Readonly<{ options: readonly [string, ...string[]] }>;

type DefinitionInputs = {
  [grantTypes.boolean]: Described;
  [grantTypes.enum]: Choice & Described;
  [grantTypes.enumSet]: Choice & Described;
  [grantTypes.number]: Described &
    Readonly<{
      max?: number;
      min?: number;
      valueType: NumberValueType;
    }>;
};

/** What `grants.create` takes, by the type of the grant. */
export type GrantDefinitionInput = {
  [Type in keyof DefinitionInputs]: DefinitionInputs[Type] & Readonly<{ type: Type }>;
}[keyof DefinitionInputs];

type WrongOption<Options extends ReadonlyArray<string>, Seen extends string = never> = Options extends readonly [
  infer First extends string,
  ...infer Rest extends ReadonlyArray<string>
]
  ? Widened<First> extends true
    ? Refused<"An option is not known when the code compiles: write it out">
    : true extends IsUnion<First>
      ? Refused<"The option is one of several: write one">
      : IsGrantName<First> extends true
        ? First extends Seen
          ? Refused<`The option "${First}" is listed twice`>
          : WrongOption<Rest, Seen | First>
        : Refused<`The option "${First}" takes only letters, digits and . _ : -`>
  : Options extends readonly []
    ? never
    : Refused<"The options are not all known when the code compiles: write them out">;

// These decide which grant is recorded, so a choice made at runtime is refused. A bound may be one of several.
type SeveralRefusals = Readonly<{
  options: Refused<"The options are one of several: write one">;
  type: Refused<"The type is one of several: write one">;
  valueType: Refused<"The value type is one of several: write one">;
}>;

type CheckedOptions<Options> =
  Options extends ReadonlyArray<string>
    ? [WrongOption<Options>] extends [never]
      ? Options
      : WrongOption<Options>
    : Options;

type CheckedValue<Input extends GrantDefinitionInput, Field extends keyof Input> = Field extends "options"
  ? CheckedOptions<Input[Field]>
  : Input[Field];

type CheckedField<Input extends GrantDefinitionInput, Field extends keyof Input> =
  // A misspelled setting, or one of another type of grant, would be dropped in silence.
  Field extends keyof Extract<GrantDefinitionInput, { type: Input["type"] }>
    ? Field extends keyof SeveralRefusals
      ? true extends IsUnion<Input[Field]>
        ? SeveralRefusals[Field]
        : CheckedValue<Input, Field>
      : Input[Field]
    : Refused<"A grant of this type has no such setting">;

/** The definition itself when it is right, and what is wrong with a field where it is not. */
// The whole definition is checked first: a mapped type would split a union into one definition per member.
export type CheckedDefinition<Input extends GrantDefinitionInput> =
  true extends IsUnion<Input>
    ? Refused<"The definition is one of several: write one">
    : {
        readonly [Field in keyof Input]: CheckedField<Input, Field>;
      };

// A bound that is given is its number. An optional one is its number or null, and an absent one is null.
type BoundOf<Input, Name extends string> = Name extends keyof Input
  ? Extract<Input[Name], number> | (undefined extends Input[Name] ? null : never)
  : null;

/** The grant as a catalog has it: without its description, and with null for a bound that is not set. */
export type DefinedGrant<Input extends GrantDefinitionInput> = Input extends { type: typeof grantTypes.boolean }
  ? Readonly<{ type: Input["type"] }>
  : Input extends Choice
    ? Readonly<{ options: Input["options"]; type: Input["type"] }>
    : Input extends { valueType: NumberValueType }
      ? Readonly<{
          max: BoundOf<Input, "max">;
          min: BoundOf<Input, "min">;
          type: Input["type"];
          valueType: Input["valueType"];
        }>
      : never;
