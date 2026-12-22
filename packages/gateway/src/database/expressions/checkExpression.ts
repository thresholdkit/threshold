import { type Expression, type ExpressionBuilder, type SqlBool, expressionBuilder, sql } from "kysely";

// A check names columns of the table it belongs to, which the helper cannot know, so every column is loosely typed.
type CheckTables = { checked: Record<string, unknown> };

type CheckBuilder = ExpressionBuilder<CheckTables, "checked"> & {
  literal: <const LiteralValue>(value: LiteralValue) => Expression<LiteralValue>;
};

// eb.lit accepts only numbers, booleans and null, and a check cannot bind parameters, so string literals need sql.lit.
const literal = <const LiteralValue>(value: LiteralValue): Expression<LiteralValue> => sql.lit(value);

export const buildCheckExpression = (build: (builder: CheckBuilder) => Expression<SqlBool>): Expression<SqlBool> =>
  build(Object.assign(expressionBuilder<CheckTables, "checked">(), { literal }));
