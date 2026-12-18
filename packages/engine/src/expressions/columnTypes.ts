import { type Expression, expressionBuilder, sql } from "kysely";

const builder = expressionBuilder<never>();

const engineEnumNames = [
  "entity_type",
  "grant_def_type",
  "layer_period",
  "layer_window_kind",
  "limit_def_type",
  "number_value_type",
  "plan_cycle_period",
  "pool_kind"
] as const;

export type EngineEnumName = (typeof engineEnumNames)[number];

export const now = builder.fn<Date>("now", []);

export const randomUuid = builder.fn<string>("gen_random_uuid", []);

// addColumn knows a fixed list of type names, so an enum column needs its schema-qualified name as an expression.
export const engineEnum = (name: EngineEnumName): Expression<unknown> => sql.id("engine", name);
