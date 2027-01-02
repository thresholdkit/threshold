import { P, match } from "ts-pattern";

import { type Layout, layoutTypes } from "./printLayout";

export type Rendered<Value> = (value: Value) => Layout;

type RenderedValue<Definition> = Definition extends Rendered<infer Value> ? Value : never;

type Definitions = Readonly<Record<string, Rendered<never>>>;

type FieldsValue<Fields extends Definitions> = { readonly [Name in keyof Fields]: RenderedValue<Fields[Name]> };

type VariantsValue<Variants extends Definitions> = {
  [Kind in keyof Variants]: RenderedValue<Variants[Kind]> & Readonly<{ type: Kind }>;
}[keyof Variants];

// What the implementation sees: the overloads have already matched each nested definition to its part of the value.
type Shape = Readonly<
  | { text: (value: unknown) => string }
  | { items: Rendered<unknown> }
  | { fields: Readonly<Record<string, Rendered<unknown>>>; isExpanded?: true }
  | { entries: Rendered<unknown>; isExpanded?: true; isTypeLiteral?: true }
  | { variants: Readonly<Record<string, Rendered<unknown>>> }
>;

export function defineRendered<Value>(shape: Readonly<{ text: (value: Value) => string }>): Rendered<Value>;
export function defineRendered<Item>(shape: Readonly<{ items: Rendered<Item> }>): Rendered<ReadonlyArray<Item>>;
export function defineRendered<Fields extends Definitions>(
  shape: Readonly<{
    fields: Fields;
    isExpanded?: true;
  }>
): Rendered<FieldsValue<Fields>>;
export function defineRendered<Value>(
  shape: Readonly<{
    entries: Rendered<Value>;
    isExpanded?: true;
    /** The members of a type, which are always expanded. */
    isTypeLiteral?: true;
  }>
): Rendered<Readonly<Record<string, Value>>>;
export function defineRendered<Variants extends Definitions>(
  shape: Readonly<{
    variants: Variants;
  }>
): Rendered<VariantsValue<Variants>>;
export function defineRendered(shape: Shape) {
  return match(shape)
    .returnType<Rendered<never>>()
    .with({ text: P.select() }, (text) => (value: unknown) => ({ text: text(value), type: layoutTypes.text }))
    .with({ items: P.select() }, (items) => (value: ReadonlyArray<unknown>) => ({
      items: value.map(items),
      type: layoutTypes.list
    }))
    .with({ fields: P._ }, ({ fields, isExpanded = false }) => (value: Readonly<Record<string, unknown>>) => ({
      isExpanded,
      isTypeLiteral: false,
      members: Object.entries(fields).map(([name, field]) => [name, field(value[name])] as const),
      type: layoutTypes.object
    }))
    .with({ entries: P._ }, (shape) => (value: Readonly<Record<string, unknown>>) => ({
      isExpanded: shape.isExpanded === true || shape.isTypeLiteral === true,
      isTypeLiteral: shape.isTypeLiteral === true,
      // Compared by code unit, so that the order does not depend on the locale of the machine.
      members: Object.entries(value)
        .toSorted(([first], [second]) => (first < second ? -1 : 1))
        .map(([key, entry]) => [key, shape.entries(entry)] as const),
      type: layoutTypes.object
    }))
    .with({ variants: P.select() }, (variants) => (value: Readonly<{ type: string }>) => {
      const variant = variants[value.type];

      // The types rule this out. A value from outside them must not render as something else.
      if (!variant) {
        throw new Error(`No definition renders the type ${JSON.stringify(value.type)}`);
      }

      return variant(value);
    })
    .exhaustive();
}
