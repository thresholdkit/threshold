// Checks of a string that is written as a literal, character by character.

type CharacterOf<Value extends string> = Value extends `${infer Head}${infer Tail}` ? Head | CharacterOf<Tail> : never;

type LowerLetter = CharacterOf<"abcdefghijklmnopqrstuvwxyz">;

type Digit = CharacterOf<"0123456789">;

type Letter = LowerLetter | Uppercase<LowerLetter>;

export type Alphanumeric = Letter | Digit;

export type LowerAlphanumeric = LowerLetter | Digit;

// A `string`, or a template with a `${string}` in it: there is nothing to check.
export type Widened<Value extends string> = Record<never, never> extends Record<Value, unknown> ? true : false;

export type MadeOf<Value extends string, Character extends string> = Value extends ""
  ? true
  : Value extends `${infer Head}${infer Tail}`
    ? Head extends Character
      ? MadeOf<Tail, Character>
      : false
    : false;

// A letter, then characters of `Rest`.
export type Named<Value extends string, Rest extends string> = Value extends `${infer Head}${infer Tail}`
  ? Head extends Letter
    ? MadeOf<Tail, Rest>
    : false
  : false;
