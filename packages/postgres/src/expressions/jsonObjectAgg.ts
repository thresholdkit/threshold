import { type Nullable } from "@thresholdkit/utilities";
import { type Expression, expressionBuilder } from "kysely";

// What JSON holds. A date would arrive as text and a bigint as a number, so neither is one.
type JsonValue = Nullable<
  boolean | number | string | ReadonlyArray<JsonValue> | Readonly<{ [key: string]: JsonValue | undefined }>
>;

const expression = expressionBuilder<never>();

// json_object_agg that answers `{}`, not null, when there are no rows. Which value stays for a key that repeats is not
// defined, and a null key is an error.
export const jsonObjectAgg = <Value extends JsonValue>({
  key,
  value
}: {
  key: Expression<string>;
  value: Expression<Value>;
}) =>
  expression.fn<Record<string, Value>>("coalesce", [
    expression.fn.agg("json_object_agg", [key, value]),
    expression.fn("json_build_object", [])
  ]);
