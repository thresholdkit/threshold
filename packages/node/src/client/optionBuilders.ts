import type { ReadonlyList } from "@thresholdkit/utilities";

import type { StructureGrant } from "../structure/structure";

import { type AtLeastOne, type BuilderResult, isResult, resultContent } from "./builderResults";
import { operators } from "./conditions";
import { type BuilderParts, defineConditions } from "./defineConditions";
import { ThresholdError, thresholdErrorCodes } from "./thresholdError";

/** What a condition asks for: one option, or any or all of several, nested as written. */
type Asked = string | Readonly<{ any: ReadonlyList<Asked> } | { all: ReadonlyList<Asked> }>;

/** What `any` and `all` of a builder return: several options and the word that combines them. */
export type Combination<Option extends string> = BuilderResult<
  Readonly<{
    grant: StructureGrant;
    key: string;
    asked: Asked;
    // Never set. It ties a combination to the options of its grant, so the one of another grant does not compile.
    optionsOfGrant?: (option: Option) => Option;
  }>
>;

export type EnumBuilder<Option extends string> = Readonly<{
  /** The value is one of these. */
  any: (...options: AtLeastOne<Option>) => Combination<Option>;
}>;

export type EnumSetBuilder<Option extends string> = Readonly<{
  /** The set has all of these. */
  all: (...items: AtLeastOne<Option | Combination<Option>>) => Combination<Option>;
  /** The set has at least one of these. */
  any: (...items: AtLeastOne<Option | Combination<Option>>) => Combination<Option>;
}>;

/** One option, or a callback that combines several with the builder it gets. */
export type Choice<Option extends string, Builder> = Option | ((q: Builder) => Combination<Option>);

type OptionGrant = Extract<StructureGrant, Readonly<{ options: ReadonlyList<string> }>>;

type OptionParts = BuilderParts<OptionGrant, Combination<string>[typeof resultContent]>;

const readOption = ({ grant, key, option }: { grant: OptionGrant; key: string; option: string }) => {
  if (!grant.options.includes(option)) {
    throw new ThresholdError({
      code: thresholdErrorCodes.unknownOption,
      message: `The grant ${JSON.stringify(key)} has no option ${JSON.stringify(String(option))}.`
    });
  }

  return option;
};

export const enumConditions = defineConditions({
  builder: ({ grant, key, origin, readEach, toResult }: OptionParts): EnumBuilder<string> => {
    const read = (option: string) => readOption({ grant, key, option });

    return { any: (...options) => toResult({ ...origin, asked: { any: readEach({ items: options, read }) } }) };
  },
  direct: readOption,
  item: "option",
  verb: operators.is
});

export const enumSetConditions = defineConditions({
  builder: ({ grant, isOwn, key, origin, readEach, refuseInvalid, toResult }: OptionParts): EnumSetBuilder<string> => {
    const read = (item: string | Combination<string>) => {
      if (isOwn(item)) {
        return item[resultContent].asked;
      }

      if (isResult(item)) {
        throw refuseInvalid();
      }

      return readOption({ grant, key, option: item });
    };

    return {
      all: (...items) => toResult({ ...origin, asked: { all: readEach({ items, read }) } }),
      any: (...items) => toResult({ ...origin, asked: { any: readEach({ items, read }) } })
    };
  },
  direct: readOption,
  item: "option",
  verb: operators.includes
});
