import { type Expression, expressionBuilder } from "kysely";

const expression = expressionBuilder<never>();

// Postgres's array(subquery): an empty subquery gives an empty array.
export const array = <Element>(subquery: Expression<Element>) =>
  expression.fn<Element[keyof Element][]>("array", [subquery]);
