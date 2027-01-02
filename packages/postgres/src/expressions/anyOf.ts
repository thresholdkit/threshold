import { type Expression, expressionBuilder } from "kysely";

const expression = expressionBuilder<never>();

// `any($1)`, with the list as one array parameter. `in` sends one parameter per value and fails above 65,535, and
// `= list` compiles but works for one value only.
export const anyOf = <Value>(values: ReadonlyArray<Value>): Expression<Value> =>
  expression.fn<Value>("any", [expression.val(values)]);
