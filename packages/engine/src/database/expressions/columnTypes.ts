import { type Expression, expressionBuilder, sql } from "kysely";

import { ENGINE_SCHEMA } from "../engineSchema";

const builder = expressionBuilder<never>();

// The first migration creates the types from this list, so after a release it must not change.
// New values need a new migration.
export const engineEnums = {
  entity_type: ["group", "individual"],
  grant_def_type: ["boolean", "enum", "enumSet", "number"],
  layer_period: ["hourly", "daily", "weekly", "monthly", "custom"],
  layer_window_kind: ["cycle", "calendar", "rolling", "firstUse"],
  limit_def_type: ["capacity", "usage"],
  number_value_type: ["decimal", "integer"],
  plan_cycle_period: ["monthly", "quarterly", "yearly"],
  pool_kind: ["shared", "individual"]
} as const;

// Stored kinds, five in all. Kept here, not imported from the domain, so the migration that creates the type cannot change when the domain list does.
export const grantTypeValues = ["boolean", "integer", "decimal", "enum", "enumSet"] as const;

type EngineEnumName = keyof typeof engineEnums | "grant_type";

export const now = builder.fn<Date>("now", []);

export const randomUuid = builder.fn<string>("gen_random_uuid", []);

// addColumn knows a fixed list of type names, so an enum column needs its schema-qualified name as an expression.
export const engineEnum = (name: EngineEnumName): Expression<unknown> => sql.id(ENGINE_SCHEMA, name);
