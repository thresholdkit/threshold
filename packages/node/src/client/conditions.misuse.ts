// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { createThreshold } from "./createThreshold";

const th = createThreshold({
  host: "https://threshold.example.com",
  key: "key",
  structure: {
    grants: {
      "history-days": { max: 365, min: 1, type: "number", valueType: "integer" },
      models: { options: ["gpt", "claude"], type: "enumSet" },
      sso: { type: "boolean" },
      tier: { options: ["standard", "priority"], type: "enum" }
    },
    version: 1
  }
});

const days = th.grant("history-days");
const models = th.grant("models");
const tier = th.grant("tier");
const month = 30;

export const emptyIs = () =>
  // @ts-expect-error `is` needs an option
  tier.is();

export const severalForIs = () =>
  // @ts-expect-error `is` takes one argument, and only `q.any` says that one of several is enough
  tier.is("standard", "priority");

export const emptyIncludes = () =>
  // @ts-expect-error `includes` needs an option
  models.includes();

export const severalForIncludes = () =>
  // @ts-expect-error `includes` takes one argument: `q.all` and `q.any` say how several combine
  models.includes("gpt", "claude");

export const arrayForIs = () =>
  // @ts-expect-error several options are combined with `q.any`, not listed in an array
  tier.is(["standard", "priority"]);

export const arrayForIncludes = () =>
  // @ts-expect-error several options are combined with `q.all` or `q.any`, not listed in an array
  models.includes(["gpt", "claude"]);

export const emptyAnyOfAnEnum = () =>
  // @ts-expect-error `any` needs an option
  tier.is((q) => q.any());

export const emptyAny = () =>
  // @ts-expect-error `any` needs an option or a combination
  models.includes((q) => q.any());

export const emptyAll = () =>
  // @ts-expect-error `all` needs an option or a combination
  models.includes((q) => q.all());

export const emptyNested = () =>
  // @ts-expect-error a nested `all` needs an option too
  models.includes((q) => q.any("gpt", q.all()));

export const arrayInACombination = () =>
  // @ts-expect-error a combination holds options and combinations, not arrays
  models.includes((q) => q.any(["gpt", "claude"]));

export const unknownOptionOfAnEnum = () =>
  // @ts-expect-error the enum has no option of this name
  tier.is("premium");

export const unknownOptionInAnyOfAnEnum = () =>
  // @ts-expect-error the enum has no option of this name
  tier.is((q) => q.any("standard", "premium"));

export const unknownOptionOfASet = () =>
  // @ts-expect-error the set has no option of this name
  models.includes("premium");

export const unknownOptionInACombination = () =>
  // @ts-expect-error the set has no option of this name
  models.includes((q) => q.all("gpt", "premium"));

export const unknownOptionInDepth = () =>
  // @ts-expect-error the set has no option of this name
  models.includes((q) => q.any(q.all("gpt", q.any("premium"))));

export const allOnAnEnum = () =>
  // @ts-expect-error a value is one option, so an enum has no `all`
  tier.is((q) => q.all("standard"));

export const nestedInAnEnum = () =>
  // @ts-expect-error `any` of an enum takes options only
  tier.is((q) => q.any(q.any("standard")));

export const returnedCombinationOfAnotherGrant = () =>
  models.includes((ofModels) => {
    // @ts-expect-error what the builder of `models` built does not fit `tier`
    tier.is(() => ofModels.any("gpt"));

    return ofModels.any("gpt");
  });

export const nestedCombinationOfAnotherGrant = () =>
  models.includes((ofModels) => {
    // @ts-expect-error what the builder of `tier` built does not fit `models`
    tier.is((ofTier) => ofModels.any(ofTier.any("standard")));

    return ofModels.any("gpt");
  });

export const optionReturnedByACallback = () =>
  // @ts-expect-error a callback returns what its builder built, not an option
  models.includes(() => "gpt");

export const nothingReturnedByACallback = () =>
  // @ts-expect-error a callback returns what its builder built
  models.includes(() => {});

export const stringBound = () =>
  // @ts-expect-error a bound is a number
  days.is((q) => q.gte("30"));

export const emptyIsOfANumber = () =>
  // @ts-expect-error `is` needs a callback
  days.is();

export const bareNumberForIs = () =>
  // @ts-expect-error the comparison is always written: `q.eq`
  days.is(month);

export const bareNumberInAny = () =>
  // @ts-expect-error `any` combines comparisons, not numbers
  days.is((q) => q.any(month));

export const bareNumberInAll = () =>
  // @ts-expect-error `all` combines comparisons, not numbers
  days.is((q) => q.all(q.gte(month), month));

export const emptyAnyOfANumber = () =>
  // @ts-expect-error `any` needs a comparison
  days.is((q) => q.any());

export const emptyAllOfANumber = () =>
  // @ts-expect-error `all` needs a comparison
  days.is((q) => q.all());

export const listOfComparisonsOfUnknownLength = (bounds: number[]) =>
  // @ts-expect-error the list can be empty
  days.is((q) => q.any(...bounds.map(q.eq)));

export const nothingReturnedForANumber = () =>
  // @ts-expect-error a callback returns what its builder built
  days.is(() => {});

export const combinationOfAnEnumForANumber = () =>
  tier.is((ofTier) => {
    // @ts-expect-error what the builder of `tier` built does not fit a number
    days.is(() => ofTier.any("standard"));

    return ofTier.any("standard");
  });

export const combinationOfASetInANumber = () =>
  models.includes((ofModels) => {
    // @ts-expect-error what the builder of `models` built is no comparison
    days.is((q) => q.any(ofModels.any("gpt")));

    return ofModels.any("gpt");
  });

export const comparisonForAnEnum = () =>
  days.is((ofDays) => {
    // @ts-expect-error a comparison does not fit an enum
    tier.is(() => ofDays.gte(month));

    return ofDays.gte(month);
  });

export const comparisonInASet = () =>
  days.is((ofDays) => {
    // @ts-expect-error a comparison is no option of a set and no combination of one
    models.includes((q) => q.any(ofDays.gte(month)));

    return ofDays.gte(month);
  });

export const listOfUnknownLength = (options: ("gpt" | "claude")[]) =>
  // @ts-expect-error the list can be empty
  models.includes((q) => q.all(...options));

export const includesOnABoolean = () =>
  // @ts-expect-error a boolean has no builders
  th.grant("sso").includes;

export const comparisonOfASet = () =>
  // @ts-expect-error only the builder of a number compares
  models.includes((q) => q.gte(month));

export const includesOnANumber = () =>
  // @ts-expect-error only a set includes options
  days.includes;
