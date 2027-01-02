// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import type { ReadonlyList } from "@thresholdkit/utilities";

import type { StructureGrant } from "../structure/structure";

import { type Rendered, defineRendered } from "./defineRendered";

const count = defineRendered({ text: (value: number) => `${value}` });
const pair = defineRendered({ fields: { first: count, second: count } });
const kindOnly = defineRendered({ fields: {} });

export const definitionOfAnotherType = (): Rendered<ReadonlyList<string>> =>
  // @ts-expect-error a definition of numbers does not render a list of strings
  defineRendered({ items: count });

export const missingField = () =>
  // @ts-expect-error a value has every field of its definition
  pair({ first: 1 });

export const kindWithoutVariant = (): Rendered<StructureGrant> =>
  // @ts-expect-error a number and an enum set have no variant
  defineRendered({ variants: { boolean: kindOnly, enum: kindOnly } });

export const twoShapes = () =>
  // @ts-expect-error a definition has one shape
  defineRendered({ items: count, text: (value: number) => `${value}` });
