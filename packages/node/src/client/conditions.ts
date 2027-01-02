import type { UnionOf } from "@thresholdkit/utilities";

/** The key of what a condition holds. It is not exported from the package. */
export const conditionContent: unique symbol = Symbol("threshold.condition");

/** A question about one grant, built on its reference. */
export type Condition = { readonly [conditionContent]: unknown };

export const operators = { includes: "includes", is: "is" } as const;

export type Operator = UnionOf<typeof operators>;

/** The method of a grant reference that builds its conditions, from what the kind of the grant lets it take. */
export type Conditions<Verb extends Operator, Choice> = Readonly<Record<Verb, (choice: Choice) => Condition>>;

/** What a boolean reference holds, as it is a condition itself: the grant is on. */
export const defineBooleanCondition = (key: string): Condition => ({
  [conditionContent]: { asked: true, key, operator: operators.is }
});
