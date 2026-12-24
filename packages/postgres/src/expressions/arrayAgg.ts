import { type Expression, expressionBuilder } from "kysely";

const expression = expressionBuilder<never>();

// array_agg that answers `[]`, not null, when there are no rows. Null values stay in the array. An enum or `name`
// column arrives as text like "{a,b}", so cast it to text first. An array column fails when a row is null or the
// lengths differ.
export const arrayAgg = <Element>(value: Expression<Element>) =>
  expression.fn<Element[]>("coalesce", [
    expression.fn.agg("array_agg", [value]),
    // PostgreSQL takes the type of this empty array from the aggregate.
    expression.val([])
  ]);
