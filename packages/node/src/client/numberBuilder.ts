import type { Nullable, ReadonlyList } from "@thresholdkit/utilities";

import { match, P } from "ts-pattern";

import type { StructureGrant } from "../structure/structure";
import type { AtLeastOne, BuilderResult, resultContent } from "./builderResults";

import { operators } from "./conditions";
import { type BuilderParts, defineConditions } from "./defineConditions";
import {
  defineNumberValues,
  intersectIntervals,
  type Interval,
  type NumberGrant,
  uniteIntervals
} from "./numberValues";
import { ThresholdError, thresholdErrorCodes } from "./thresholdError";

/** What a condition asks of a number: one comparison, or any or all of several, nested as written. */
export type NumberAsked = Readonly<
  | { eq: number }
  | { gt: number }
  | { gte: number }
  | { lt: number }
  | { lte: number }
  | { between: Readonly<{ min: number; max: number }> }
  | { any: ReadonlyList<NumberAsked> }
  | { all: ReadonlyList<NumberAsked> }
>;

/** What the builder of a number returns: a comparison, or several and the word that combines them. */
export type Comparison = BuilderResult<
  Readonly<{
    grant: StructureGrant;
    key: string;
    asked: NumberAsked;
    // The values of the grant that meet it, by which an `all` that nothing can meet is found.
    intervals: ReadonlyList<Interval>;
  }>
>;

export type NumberBuilder = Readonly<{
  eq: (bound: number) => Comparison;
  gt: (bound: number) => Comparison;
  gte: (bound: number) => Comparison;
  lt: (bound: number) => Comparison;
  lte: (bound: number) => Comparison;
  /** Both ends are included. */
  between: (range: { min: number; max: number }) => Comparison;
  /** The value meets all of these. */
  all: (...items: AtLeastOne<Comparison>) => Comparison;
  /** The value meets at least one of these. */
  any: (...items: AtLeastOne<Comparison>) => Comparison;
}>;

const describeAsked: (asked: NumberAsked) => string = (asked) =>
  match(asked)
    .returnType<string>()
    .with({ eq: P.select() }, (bound) => `eq(${bound})`)
    .with({ gt: P.select() }, (bound) => `gt(${bound})`)
    .with({ gte: P.select() }, (bound) => `gte(${bound})`)
    .with({ lt: P.select() }, (bound) => `lt(${bound})`)
    .with({ lte: P.select() }, (bound) => `lte(${bound})`)
    .with({ between: P.select() }, ({ max, min }) => `between ${min} and ${max}`)
    .with({ any: P.select() }, (parts) => `any(${parts.map(describeAsked).join(", ")})`)
    .with({ all: P.select() }, (parts) => `all(${parts.map(describeAsked).join(", ")})`)
    .exhaustive();

export const numberConditions = defineConditions({
  builder: ({
    grant,
    key,
    origin,
    readEach,
    readResult,
    toResult
  }: BuilderParts<NumberGrant, Comparison[typeof resultContent]>): NumberBuilder => {
    const values = defineNumberValues(grant);

    const combine = ({ asked, intervals }: { asked: NumberAsked; intervals: ReadonlyList<Interval> }) => {
      if (intervals.length === 0) {
        throw new ThresholdError({
          code: thresholdErrorCodes.impossibleCondition,
          message: `No value of the grant ${JSON.stringify(key)} can meet ${describeAsked(asked)}: its values are ${values.description}.`
        });
      }

      return toResult({ ...origin, asked, intervals });
    };

    const assertFinite = (bound: number) => {
      if (!Number.isFinite(bound)) {
        throw new ThresholdError({
          code: thresholdErrorCodes.invalidBound,
          message: `A bound of the grant ${JSON.stringify(key)} is not a finite number.`
        });
      }
    };

    const compare = ({ asked, bound, range }: { asked: NumberAsked; bound: number; range: Partial<Interval> }) => {
      assertFinite(bound);

      return combine({ asked, intervals: values.within(range) });
    };

    return {
      all: (...items) => {
        const parts = readEach({ items, read: readResult });

        return combine({
          asked: { all: parts.map((part) => part.asked) },
          intervals: parts.map((part) => part.intervals).reduce((left, right) => intersectIntervals({ left, right }))
        });
      },
      any: (...items) => {
        const parts = readEach({ items, read: readResult });

        return combine({
          asked: { any: parts.map((part) => part.asked) },
          intervals: uniteIntervals(parts.flatMap((part) => part.intervals))
        });
      },
      // A plain JavaScript caller can leave the range or a bound out, which is then refused as not finite.
      between: (range: Nullable<{ min?: number; max?: number }>) => {
        const { max = Number.NaN, min = Number.NaN } = range ?? {};
        assertFinite(min);
        assertFinite(max);

        if (min > max) {
          throw new ThresholdError({
            code: thresholdErrorCodes.invalidBound,
            message: `A range of the grant ${JSON.stringify(key)} has its min above its max.`
          });
        }

        return combine({ asked: { between: { max, min } }, intervals: values.within({ from: min, to: max }) });
      },
      eq: (bound) => compare({ asked: { eq: bound }, bound, range: { from: bound, to: bound } }),
      gt: (bound) => compare({ asked: { gt: bound }, bound, range: { from: bound, fromOpen: true } }),
      gte: (bound) => compare({ asked: { gte: bound }, bound, range: { from: bound } }),
      lt: (bound) => compare({ asked: { lt: bound }, bound, range: { to: bound, toOpen: true } }),
      lte: (bound) => compare({ asked: { lte: bound }, bound, range: { to: bound } })
    };
  },
  item: "comparison",
  verb: operators.is
});
