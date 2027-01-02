import { type Expression, expressionBuilder } from "kysely";

// json_strip_nulls removes null object fields at every depth, but keeps null array items and a top-level null.
type StripNulls<Value> = Value extends ReadonlyArray<infer Item> ? StripNullsOfArray<Item> : StripNullsOfValue<Value>;

type StripNullsOfArray<Item> = StripNulls<Item>[];

type StripNullsOfValue<Value> = Value extends object ? ObjectWithoutNulls<Value> : Value;

// Flattens the two mapped types into one object type, so the result reads as a plain object.
type ObjectWithoutNulls<Value> = {
  [Key in keyof (RequiredKeys<Value> & OptionalKeys<Value>)]: (RequiredKeys<Value> & OptionalKeys<Value>)[Key];
};

type RequiredKeys<Value> = { [Key in keyof Value as null extends Value[Key] ? never : Key]: StripNulls<Value[Key]> };

type OptionalKeys<Value> = {
  [Key in keyof Value as null extends Value[Key] ? Key : never]?: StripNulls<Exclude<Value[Key], null>>;
};

const expression = expressionBuilder<never>();

export const jsonStripNulls = <Json>(json: Expression<Json>) =>
  expression.fn<StripNulls<Json>>("json_strip_nulls", [json]);
