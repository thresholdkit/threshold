import type { Nullable, ReadonlyList } from "@thresholdkit/utilities";

import { numberValueTypes } from "@thresholdkit/domain";
import { match, P } from "ts-pattern";

import type { StructureGrant } from "../structure/structure";

export type NumberGrant = Extract<StructureGrant, { type: "number" }>;

/** The numbers from one end to the other. An open end is not one of them. */
export type Interval = Readonly<{
  from: number;
  to: number;
  fromOpen: boolean;
  toOpen: boolean;
}>;

const hasValues = ({ from, fromOpen, to, toOpen }: Interval) => from < to || (from === to && !fromOpen && !toOpen);

const overlap = ({ left, right }: { left: Interval; right: Interval }): Interval => {
  const from = Math.max(left.from, right.from);
  const to = Math.min(left.to, right.to);

  return {
    from,
    fromOpen: (left.from === from && left.fromOpen) || (right.from === from && right.fromOpen),
    to,
    toOpen: (left.to === to && left.toOpen) || (right.to === to && right.toOpen)
  };
};

/** The values that are in both lists. */
export const intersectIntervals = ({ left, right }: { left: ReadonlyList<Interval>; right: ReadonlyList<Interval> }) =>
  left.flatMap((one) => right.map((other) => overlap({ left: one, right: other }))).filter(hasValues);

const joinsTo = ({ earlier, later }: { earlier: Interval; later: Interval }) =>
  later.from < earlier.to || (later.from === earlier.to && !(later.fromOpen && earlier.toOpen));

const join = ({ earlier, later }: { earlier: Interval; later: Interval }): Interval => {
  const to = Math.max(earlier.to, later.to);

  return {
    from: earlier.from,
    fromOpen: earlier.fromOpen,
    to,
    toOpen: (earlier.to !== to || earlier.toOpen) && (later.to !== to || later.toOpen)
  };
};

// Of two that start at one number, the closed one comes first, so that it gives the joined interval its start.
const byStart = (left: Interval, right: Interval) =>
  left.from === right.from ? Number(left.fromOpen) - Number(right.fromOpen) : left.from - right.from;

/** The values that are in any of the intervals, with those that overlap or touch joined into one. */
export const uniteIntervals = (intervals: ReadonlyList<Interval>) =>
  intervals.toSorted(byStart).reduce<Interval[]>((united, later) => {
    const earlier = united.at(-1);

    return earlier !== undefined && joinsTo({ earlier, later })
      ? [...united.slice(0, -1), join({ earlier, later })]
      : [...united, later];
  }, []);

// Whole numbers get closed ends, so that `gt(5)` and `lt(6)` have nothing in common.
const toWholeNumbers = ({ from, fromOpen, to, toOpen }: Interval): Interval => {
  const first = fromOpen ? Math.floor(from) + 1 : Math.ceil(from);
  const last = toOpen ? Math.ceil(to) - 1 : Math.floor(to);

  // Beyond the safe integers, one more or one less can be the same number: then the end stays open.
  return { from: first, fromOpen: fromOpen && first === from, to: last, toOpen: toOpen && last === to };
};

const describeBounds = (bounds: { min: Nullable<number>; max: Nullable<number> }) =>
  match(bounds)
    .with({ max: null, min: null }, () => "")
    .with({ max: P.number.select(), min: null }, (max) => ` up to ${max}`)
    .with({ max: null, min: P.number.select() }, (min) => ` from ${min}`)
    .with({ max: P.number, min: P.number }, ({ max, min }) => ` from ${min} to ${max}`)
    .exhaustive();

/** The values that a number grant can have, and which of them lie in a range. */
export const defineNumberValues = ({ max, min, valueType }: NumberGrant) => {
  const isInteger = valueType === numberValueTypes.integer;
  const all: Interval = {
    from: min ?? Number.NEGATIVE_INFINITY,
    fromOpen: false,
    to: max ?? Number.POSITIVE_INFINITY,
    toOpen: false
  };

  return {
    description: `${isInteger ? "whole numbers" : "numbers"}${describeBounds({ max, min })}`,
    /** The values of the grant in a range: one interval, or none. An end that is left out is not limited. */
    within: ({
      from = Number.NEGATIVE_INFINITY,
      fromOpen = false,
      to = Number.POSITIVE_INFINITY,
      toOpen = false
    }: Partial<Interval>) => {
      const cut = overlap({ left: all, right: { from, fromOpen, to, toOpen } });

      return [isInteger ? toWholeNumbers(cut) : cut].filter(hasValues);
    }
  };
};
