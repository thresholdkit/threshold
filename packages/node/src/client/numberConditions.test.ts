import { match, P } from "ts-pattern";
import { describe, expect, it } from "vite-plus/test";

import type { AtLeastOne } from "./builderResults";
import type { Comparison, NumberAsked, NumberBuilder } from "./numberBuilder";

import { conditionContent } from "./conditions";
import { createThreshold } from "./createThreshold";
import { ThresholdError } from "./thresholdError";

const th = createThreshold({
  host: "http://localhost:3000",
  key: "key",
  structure: {
    grants: {
      balance: { max: null, min: null, type: "number", valueType: "integer" },
      "history-days": { max: 365, min: 1, type: "number", valueType: "integer" },
      ratio: { max: null, min: null, type: "number", valueType: "decimal" },
      "sample-rate": { max: 1, min: 0, type: "number", valueType: "decimal" },
      seats: { max: null, min: 1, type: "number", valueType: "integer" },
      temperature: { max: -10, min: null, type: "number", valueType: "decimal" }
    },
    version: 1
  }
});

const days = th.grant("history-days");
const rate = th.grant("sample-rate");
const seats = th.grant("seats");
const temperature = th.grant("temperature");
const balance = th.grant("balance");
const ratio = th.grant("ratio");

const defineDays = ({ max }: { max: number }) =>
  createThreshold({
    host: "http://localhost:3000",
    key: "key",
    structure: { grants: { "history-days": { max, min: 1, type: "number", valueType: "integer" } }, version: 1 }
  }).grant("history-days");

// A table writes what it asks as data, and this calls the builder for it.
type Written =
  | Exclude<NumberAsked, { any: unknown } | { all: unknown }>
  | { any: AtLeastOne<Written> }
  | { all: AtLeastOne<Written> };

const write = ({ q, written }: { q: NumberBuilder; written: Written }): Comparison => {
  const writeEach = ([first, ...rest]: AtLeastOne<Written>): AtLeastOne<Comparison> => [
    write({ q, written: first }),
    ...rest.map((item) => write({ q, written: item }))
  ];

  return match(written)
    .with({ eq: P.select() }, q.eq)
    .with({ gt: P.select() }, q.gt)
    .with({ gte: P.select() }, q.gte)
    .with({ lt: P.select() }, q.lt)
    .with({ lte: P.select() }, q.lte)
    .with({ between: P.select() }, q.between)
    .with({ any: P.select() }, (items) => q.any(...writeEach(items)))
    .with({ all: P.select() }, (items) => q.all(...writeEach(items)))
    .exhaustive();
};

type Reference = Pick<typeof days, "is">;

const ask = ({ grant, written }: { grant: Reference; written: Written }) => grant.is((q) => write({ q, written }));

const month = 30;

const refusal = (code: string) => expect.objectContaining({ code });

describe("conditions on a number", () => {
  it.each<{ name: string; written: Written }>([
    { name: "eq", written: { eq: 30 } },
    { name: "gt", written: { gt: 30 } },
    { name: "gte", written: { gte: 30 } },
    { name: "lt", written: { lt: 30 } },
    { name: "lte", written: { lte: 30 } },
    { name: "between", written: { between: { max: 90, min: 30 } } },
    { name: "a between with its min equal to its max", written: { between: { max: 30, min: 30 } } },
    { name: "any", written: { any: [{ eq: 7 }, { eq: 30 }] } },
    { name: "any of a comparison and a range", written: { any: [{ lt: 7 }, { between: { max: 90, min: 30 } }] } },
    { name: "all", written: { all: [{ gte: 30 }, { lt: 90 }] } },
    { name: "an all in an any", written: { any: [{ all: [{ gte: 30 }, { lt: 90 }] }, { eq: 7 }] } },
    { name: "an any in an all", written: { all: [{ any: [{ lt: 7 }, { gt: 30 }] }, { lte: 90 }] } },
    {
      name: "deeper nesting, single items included",
      written: { any: [{ all: [{ any: [{ eq: 7 }] }, { all: [{ lt: 30 }] }] }, { gt: 90 }] }
    }
  ])("keeps the tree as it is written: $name", ({ written }) => {
    expect(ask({ grant: days, written })[conditionContent]).toStrictEqual({
      asked: written,
      key: "history-days",
      operator: "is"
    });
  });

  it("between reads bounds that the range inherits", () => {
    const range: { min: number; max: number } = Object.create({ max: 31, min: 28 });

    expect(days.is((q) => q.between(range))[conditionContent]).toStrictEqual({
      asked: { between: { max: 31, min: 28 } },
      key: "history-days",
      operator: "is"
    });
  });

  it("between refuses a min above its max", () => {
    const built = () => ask({ grant: days, written: { between: { max: 1, min: 2 } } });

    expect(built).toThrow(ThresholdError);
    expect(built).toThrow(refusal("invalid_bound"));
  });

  it.each<{ name: string; written: Written }>([
    { name: "NaN", written: { eq: Number.NaN } },
    { name: "Infinity", written: { gte: Number.POSITIVE_INFINITY } },
    { name: "NaN as a min", written: { between: { max: 30, min: Number.NaN } } },
    { name: "Infinity as a max", written: { between: { max: Number.POSITIVE_INFINITY, min: 1 } } },
    { name: "NaN inside an any", written: { any: [{ eq: 7 }, { lt: Number.NaN }] } }
  ])("a bound that is not a finite number throws: $name", ({ written }) => {
    expect(() => ask({ grant: days, written })).toThrow(refusal("invalid_bound"));
  });

  it.each([
    { given: [], name: "no range" },
    { given: [null], name: "null" },
    { given: [{ min: 1 }], name: "a range without its max" }
  ])("between throws in plain JavaScript for $name", ({ given }) => {
    expect(() => days.is((q) => Reflect.apply(q.between, undefined, given))).toThrow(refusal("invalid_bound"));
  });

  it.each([
    { grant: days, name: "eq above the max", written: { eq: 366 } },
    { grant: days, name: "eq below the min", written: { eq: 0 } },
    { grant: days, name: "eq between two whole numbers", written: { eq: 1.5 } },
    { grant: days, name: "gt the max", written: { gt: 365 } },
    { grant: days, name: "gte above the max", written: { gte: 366 } },
    { grant: days, name: "lt the min", written: { lt: 1 } },
    { grant: days, name: "lte below the min", written: { lte: 0 } },
    { grant: rate, name: "gt the max of a decimal", written: { gt: 1 } },
    { grant: rate, name: "eq above the max of a decimal", written: { eq: 1.01 } },
    { grant: seats, name: "lt the min without a max", written: { lt: 1 } },
    { grant: temperature, name: "gte above the max without a min", written: { gte: -9.5 } },
    { grant: balance, name: "eq of no whole number without bounds", written: { eq: 0.5 } },
    { grant: days, name: "a range above the max", written: { between: { max: 500, min: 366 } } },
    { grant: days, name: "a range below the min", written: { between: { max: 0, min: -5 } } },
    { grant: days, name: "a range without a whole number", written: { between: { max: 1.8, min: 1.2 } } },
    { grant: days, name: "a dead branch in an any", written: { any: [{ eq: 7 }, { gt: 365 }] } },
    { grant: days, name: "a dead branch in depth", written: { any: [{ eq: 7 }, { all: [{ lt: 1 }] }] } },
    { grant: days, name: "lt and gt apart", written: { all: [{ lt: 7 }, { gt: 30 }] } },
    { grant: days, name: "two different values", written: { all: [{ eq: 7 }, { eq: 30 }] } },
    {
      grant: days,
      name: "a value in the gap of an any",
      written: { all: [{ any: [{ lt: 7 }, { gt: 30 }] }, { eq: 10 }] }
    },
    {
      grant: days,
      name: "two anys with nothing in common",
      written: { all: [{ any: [{ eq: 7 }, { eq: 30 }] }, { any: [{ eq: 8 }, { gt: 31 }] }, { lt: 31 }] }
    },
    {
      grant: days,
      name: "a nested all that the outer one excludes",
      written: { all: [{ all: [{ gt: 5 }, { lte: 10 }] }, { gt: 10 }] }
    },
    { grant: days, name: "no whole number between", written: { all: [{ gt: 5 }, { lt: 6 }] } },
    {
      grant: balance,
      name: "no whole number between, without bounds",
      written: { all: [{ gt: 5 }, { lt: 6 }] }
    },
    { grant: balance, name: "lt and gt apart without bounds", written: { all: [{ lt: 7 }, { gt: 30 }] } },
    {
      grant: balance,
      name: "gt and eq a number too large to add one to",
      written: { all: [{ gt: 9_007_199_254_740_992 }, { eq: 9_007_199_254_740_992 }] }
    },
    {
      grant: balance,
      name: "lt and eq a number too low to take one from",
      written: { all: [{ lt: -9_007_199_254_740_992 }, { eq: -9_007_199_254_740_992 }] }
    },
    { grant: days, name: "gte and lt one number", written: { all: [{ gte: 1 }, { lt: 1 }] } },
    { grant: ratio, name: "gt and lte one decimal", written: { all: [{ gt: 0.5 }, { lte: 0.5 }] } },
    { grant: ratio, name: "gte and lt one decimal", written: { all: [{ gte: 0.5 }, { lt: 0.5 }] } },
    {
      grant: ratio,
      name: "a decimal that an any leaves out",
      written: { all: [{ any: [{ lt: 0.5 }, { gt: 0.5 }] }, { eq: 0.5 }] }
    }
  ] satisfies { grant: Reference; name: string; written: Written }[])(
    "a condition that no value can meet throws: $name",
    ({ grant, written }) => {
      expect(() => ask({ grant, written })).toThrow(refusal("impossible_condition"));
    }
  );

  it.each([
    { grant: days, name: "eq the min", written: { eq: 1 } },
    { grant: days, name: "eq the max", written: { eq: 365 } },
    { grant: days, name: "gt just under the max", written: { gt: 364 } },
    { grant: days, name: "gt a fraction under the max", written: { gt: 364.5 } },
    { grant: days, name: "gte the max", written: { gte: 365 } },
    { grant: days, name: "lt just over the min", written: { lt: 2 } },
    { grant: days, name: "lte the min", written: { lte: 1 } },
    { grant: days, name: "gte far under the min, which is always true", written: { gte: -100 } },
    { grant: rate, name: "eq a decimal", written: { eq: 0.5 } },
    { grant: rate, name: "gt just under the max of a decimal", written: { gt: 0.99 } },
    { grant: seats, name: "gte a large number without a max", written: { gte: 1_000_000 } },
    { grant: temperature, name: "lt a low number without a min", written: { lt: -1_000_000 } },
    { grant: days, name: "a range that touches the max", written: { between: { max: 1000, min: 365 } } },
    { grant: days, name: "a range that touches the min", written: { between: { max: 1, min: -5 } } },
    { grant: days, name: "a range with one whole number", written: { between: { max: 2.5, min: 1.5 } } },
    { grant: balance, name: "a range without bounds", written: { between: { max: 0, min: -3 } } },
    { grant: days, name: "one whole number between", written: { all: [{ gt: 5 }, { lt: 7 }] } },
    { grant: ratio, name: "decimals between two whole numbers", written: { all: [{ gt: 5 }, { lt: 6 }] } },
    { grant: ratio, name: "gte and lte one decimal", written: { all: [{ gte: 0.5 }, { lte: 0.5 }] } },
    { grant: balance, name: "gte and lte one number without bounds", written: { all: [{ gte: 1 }, { lte: 1 }] } },
    {
      grant: days,
      name: "a value in one side of an any",
      written: { all: [{ any: [{ lt: 7 }, { gt: 30 }] }, { eq: 31 }] }
    },
    {
      grant: ratio,
      name: "an any that joins two open ends with a value",
      written: { all: [{ any: [{ lt: 0.5 }, { gt: 0.5 }, { eq: 0.5 }] }, { eq: 0.5 }] }
    },
    {
      grant: days,
      name: "the later of overlapping ranges in an any",
      written: {
        all: [{ any: [{ between: { max: 20, min: 10 } }, { between: { max: 12, min: 5 } }] }, { eq: 20 }]
      }
    },
    {
      grant: days,
      name: "anys that meet in one value",
      written: { all: [{ any: [{ eq: 7 }, { eq: 30 }] }, { any: [{ eq: 8 }, { gte: 30 }] }] }
    },
    { grant: days, name: "an all that is always true", written: { all: [{ gte: 1 }, { lte: 365 }] } }
  ] satisfies { grant: Reference; name: string; written: Written }[])(
    "a condition that some value can meet is built: $name",
    ({ grant, written }) => {
      expect(() => ask({ grant, written })).not.toThrow();
    }
  );

  it.each([
    {
      grant: days,
      message: 'No value of the grant "history-days" can meet gte(400): its values are whole numbers from 1 to 365.',
      written: { gte: 400 }
    },
    {
      grant: seats,
      message: 'No value of the grant "seats" can meet eq(0): its values are whole numbers from 1.',
      written: { eq: 0 }
    },
    {
      grant: temperature,
      message: 'No value of the grant "temperature" can meet eq(0): its values are numbers up to -10.',
      written: { eq: 0 }
    },
    {
      grant: balance,
      message: 'No value of the grant "balance" can meet eq(0.5): its values are whole numbers.',
      written: { eq: 0.5 }
    },
    {
      grant: days,
      message:
        'No value of the grant "history-days" can meet between 400 and 500: its values are whole numbers from 1 to 365.',
      written: { between: { max: 500, min: 400 } }
    },
    {
      grant: days,
      message:
        'No value of the grant "history-days" can meet all(any(lt(7), gt(30)), eq(10)): its values are whole numbers from 1 to 365.',
      written: { all: [{ any: [{ lt: 7 }, { gt: 30 }] }, { eq: 10 }] }
    }
  ] satisfies { grant: Reference; message: string; written: Written }[])(
    "an impossible condition says what the values are: $message",
    ({ grant, message, written }) => {
      expect(() => ask({ grant, written })).toThrow(message);
    }
  );

  it.each([
    { name: "any", written: () => days.is((q) => Reflect.apply(q.any, undefined, [])) },
    { name: "all", written: () => days.is((q) => Reflect.apply(q.all, undefined, [])) },
    { name: "all in an any", written: () => days.is((q) => q.any(Reflect.apply(q.all, undefined, []))) },
    { name: "any in an all", written: () => days.is((q) => q.all(Reflect.apply(q.any, undefined, []))) }
  ])("an empty combination throws: $name", ({ written }) => {
    expect(written).toThrow(refusal("empty_condition"));
  });

  it.each([
    { given: [], name: "no callback" },
    { given: [month], name: "a number" },
    { given: ["30"], name: "text" },
    { given: [() => {}], name: "a callback that returns nothing" },
    { given: [() => null], name: "a callback that returns null" },
    { given: [() => month], name: "a callback that returns a number" },
    { given: [() => ({ gte: 30 })], name: "a callback that returns an object of its own" },
    { given: [() => days.is((q) => Reflect.apply(q.gte, undefined, [1]))], name: "a callback that returns a condition" }
  ])("is throws in plain JavaScript for $name", ({ given }) => {
    expect(() => Reflect.apply(days.is, undefined, given)).toThrow(refusal("invalid_condition"));
  });

  const notComparisons = [
    { item: 30, name: "a number" },
    { item: undefined, name: "nothing" },
    { item: { gte: 30 }, name: "an object of its own" }
  ];

  it.each(notComparisons)("any refuses an item that is no comparison in plain JavaScript: $name", ({ item }) => {
    expect(() => days.is((q) => Reflect.apply(q.any, undefined, [item]))).toThrow(refusal("invalid_condition"));
  });

  it.each(notComparisons)("all refuses an item that is no comparison in plain JavaScript: $name", ({ item }) => {
    expect(() => days.is((q) => Reflect.apply(q.all, undefined, [item]))).toThrow(refusal("invalid_condition"));
  });

  it.each([
    { is: seats.is, name: "another key" },
    { is: defineDays({ max: 10 }).is, name: "the same key with other bounds in another client" }
  ])("a comparison is refused by a grant of $name", ({ is }) => {
    days.is((ofDays) => {
      const longer = ofDays.gte(month);

      expect(() => is(() => longer)).toThrow(refusal("invalid_condition"));

      return longer;
    });
  });

  it.each([
    { is: seats.is, name: "another key" },
    { is: defineDays({ max: 10 }).is, name: "the same key with other bounds in another client" }
  ])("a nested comparison is refused by a grant of $name", ({ is }) => {
    days.is((ofDays) => {
      const longer = ofDays.gte(month);

      expect(() => is((q) => q.any(longer))).toThrow(refusal("invalid_condition"));

      return longer;
    });
  });

  it("a comparison fits another reference to the same grant", () => {
    days.is((ofDays) => {
      const longer = ofDays.gte(month);

      expect(() => th.grant("history-days").is(() => longer)).not.toThrow();

      return longer;
    });
  });
});
