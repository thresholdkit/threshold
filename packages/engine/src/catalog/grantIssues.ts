import type { GrantSpec, IssuePath, ProtocolIssue } from "@thresholdkit/migration-protocol";
import type { Nullable, ReadonlyList } from "@thresholdkit/utilities";

import {
  type BoundsProblem,
  type NumberValueType,
  GRANT_DECIMAL_SCALE,
  GRANT_DESCRIPTION_MAX_LENGTH,
  GRANT_KEY_MAX_LENGTH,
  GRANT_KEY_MIN_LENGTH,
  GRANT_NAME_PATTERN,
  GRANT_OPTION_MAX_LENGTH,
  GRANT_OPTION_MIN_LENGTH,
  boundsProblems,
  catalogIssueCodes,
  grantTypes,
  numberValueTypes
} from "@thresholdkit/domain";
import { P, match } from "ts-pattern";

import { toIssue } from "./catalogIssues";

// A parsed record drops this name, so a catalog read could never answer a grant called so.
const UNREADABLE_KEY = "__proto__";

const isGrantKey = (key: string) =>
  key !== UNREADABLE_KEY &&
  key.length >= GRANT_KEY_MIN_LENGTH &&
  key.length <= GRANT_KEY_MAX_LENGTH &&
  GRANT_NAME_PATTERN.test(key);

const isOption = (option: string) =>
  option.length >= GRANT_OPTION_MIN_LENGTH &&
  option.length <= GRANT_OPTION_MAX_LENGTH &&
  GRANT_NAME_PATTERN.test(option);

export const keyIssues = ({ key, path }: { key: string; path: IssuePath }): ProtocolIssue[] =>
  isGrantKey(key)
    ? []
    : [
        toIssue({
          code: catalogIssueCodes.invalidKey,
          message: `"${key}" is not a valid grant key: use ${GRANT_KEY_MIN_LENGTH} to ${GRANT_KEY_MAX_LENGTH} letters, digits and . _ : -`,
          params: { key },
          path
        })
      ];

// The `u` flag counts characters, as PostgreSQL does. `length` counts an emoji as two.
const FITTING_DESCRIPTION = new RegExp(`^.{0,${GRANT_DESCRIPTION_MAX_LENGTH}}$`, "su");

export const descriptionIssues = ({
  description,
  path
}: {
  description: string | undefined;
  path: IssuePath;
}): ProtocolIssue[] =>
  description !== undefined && !FITTING_DESCRIPTION.test(description)
    ? [
        toIssue({
          code: catalogIssueCodes.descriptionTooLong,
          message: `The description is longer than ${GRANT_DESCRIPTION_MAX_LENGTH} characters`,
          params: { max: GRANT_DESCRIPTION_MAX_LENGTH },
          path
        })
      ]
    : [];

const DOUBLE_EXACT_BITS = 46;
// From 2^46 two numbers that differ in the second decimal place can be the same JavaScript number.
const UNSAFE_DECIMAL = 2 ** DOUBLE_EXACT_BITS;

// What can be wrong with one bound by itself.
type ValueProblem = Exclude<BoundsProblem, typeof boundsProblems.minAboveMax>;

const boundChecks: Record<NumberValueType, (value: number) => Nullable<ValueProblem>> = {
  [numberValueTypes.decimal]: (value) => {
    if (Math.abs(value) >= UNSAFE_DECIMAL) {
      return boundsProblems.notSafe;
    }

    return Number(value.toFixed(GRANT_DECIMAL_SCALE)) === value ? null : boundsProblems.tooManyDecimals;
  },
  [numberValueTypes.integer]: (value) => {
    if (!Number.isInteger(value)) {
      return boundsProblems.notInteger;
    }

    return Number.isSafeInteger(value) ? null : boundsProblems.notSafe;
  }
};

const boundMessages: Record<ValueProblem, (a: { bound: string; value: number }) => string> = {
  [boundsProblems.notInteger]: ({ bound, value }) => `The ${bound} ${value} must be a whole number`,
  [boundsProblems.notSafe]: ({ bound, value }) => `The ${bound} ${value} is too large to be stored exactly`,
  [boundsProblems.tooManyDecimals]: ({ bound, value }) =>
    `The ${bound} ${value} has more than ${GRANT_DECIMAL_SCALE} decimal places`
};

const boundsIssues = ({
  max,
  min,
  path,
  valueType
}: {
  max: number | undefined;
  min: number | undefined;
  path: IssuePath;
  valueType: NumberValueType;
}): ProtocolIssue[] => {
  const bounds = [
    { bound: "min", value: min },
    { bound: "max", value: max }
  ];
  const issues = bounds.flatMap(({ bound, value }) => {
    if (value === undefined) {
      return [];
    }

    const reason = boundChecks[valueType](value);

    if (reason === null) {
      return [];
    }

    return [
      toIssue({
        code: catalogIssueCodes.invalidBounds,
        message: boundMessages[reason]({ bound, value }),
        params: {
          bound,
          reason,
          value,
          ...(reason === boundsProblems.tooManyDecimals && { scale: GRANT_DECIMAL_SCALE })
        },
        path
      })
    ];
  });

  // Bounds that are wrong by themselves are not compared.
  if (issues.length > 0 || min === undefined || max === undefined || min <= max) {
    return issues;
  }

  return [
    toIssue({
      code: catalogIssueCodes.invalidBounds,
      message: `The minimum ${min} is above the maximum ${max}`,
      params: { max, min, reason: boundsProblems.minAboveMax },
      path
    })
  ];
};

const optionIssues = ({ options, path }: { options: ReadonlyList<string>; path: IssuePath }): ProtocolIssue[] => {
  if (options.length === 0) {
    return [
      toIssue({
        code: catalogIssueCodes.emptyOptions,
        message: "An enum grant needs at least one option",
        params: {},
        path
      })
    ];
  }

  const seen = new Set<string>();
  const repeated = new Set<string>();

  for (const option of options) {
    (seen.has(option) ? repeated : seen).add(option);
  }

  const malformed = [...seen].flatMap((option) =>
    !isOption(option)
      ? [
          toIssue({
            code: catalogIssueCodes.invalidOption,
            message: `"${option}" is not a valid option: use ${GRANT_OPTION_MIN_LENGTH} to ${GRANT_OPTION_MAX_LENGTH} letters, digits and . _ : -`,
            params: { option },
            path
          })
        ]
      : []
  );
  const duplicated = [...repeated].map((option) =>
    toIssue({
      code: catalogIssueCodes.duplicateOption,
      message: `The option "${option}" is listed more than once`,
      params: { option },
      path
    })
  );

  return [...malformed, ...duplicated];
};

export const specIssues = ({ path, spec }: { path: IssuePath; spec: GrantSpec }) =>
  match(spec)
    .returnType<ProtocolIssue[]>()
    .with({ type: grantTypes.boolean }, () => [])
    .with({ type: grantTypes.number }, ({ max, min, valueType }) => boundsIssues({ max, min, path, valueType }))
    .with({ options: P.select(), type: P.union(grantTypes.enum, grantTypes.enumSet) }, (options) =>
      optionIssues({ options, path })
    )
    .exhaustive();
