import type { failureStatuses, systemStatuses } from "@thresholdkit/routes";
import type { UnionOf, Refused } from "@thresholdkit/utilities";

type FailureStatus = UnionOf<typeof failureStatuses>;
type ErrorStatus = FailureStatus | UnionOf<typeof systemStatuses>;

/** One error that a request can be answered with. */
export type ErrorDefinition<
  Code extends Lowercase<string> = Lowercase<string>,
  Status extends ErrorStatus = ErrorStatus
> = {
  /** What a caller tells the error by, in snake_case. One code has one status and one summary. */
  readonly code: Code;
  readonly status: Status;
  /** One sentence for people, which holds no values. It is the `message` of the answer and cannot be blank. */
  readonly summary: string;
};

// What an action may declare.
export type ActionError = ErrorDefinition<Lowercase<string>, FailureStatus>;

type ErrorSet<Errors extends Readonly<Record<string, ErrorDefinition>>> = Errors & {
  // The errors of the set in the order written.
  readonly all: () => readonly Errors[keyof Errors][];
};

// "all" is a member of every set already.
type NamesFit<Errors> = "all" extends keyof Errors ? Refused<'"all" lists the errors of a set'> : unknown;

export type CodeOf<Errors extends { all: () => readonly ErrorDefinition[] }> = ReturnType<
  Errors["all"]
>[number]["code"];

const toSet = <Errors extends Readonly<Record<string, ErrorDefinition>>>(errors: Errors): ErrorSet<Errors> => {
  const listed: Errors[keyof Errors][] = [];

  for (const name in errors) {
    if (Object.hasOwn(errors, name)) {
      listed.push(errors[name]);
    }
  }

  // A new array for each caller, so that none can change the set.
  return { ...errors, all: () => [...listed] };
};

/** Declares errors, each once, next to the code that returns them. An action lists the ones that it may return. */
export const defineErrors = <const Errors extends Readonly<Record<string, ActionError>>>(
  errors: Errors & NamesFit<Errors>
) => toSet<Errors>(errors);

export const defineSystemErrors = <const Errors extends Readonly<Record<string, ErrorDefinition>>>(
  errors: Errors & NamesFit<Errors>
) => toSet<Errors>(errors);
