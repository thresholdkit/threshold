import type { Nullable } from "@thresholdkit/utilities";

import { type Expression, sql } from "kysely";
import { expectTypeOf } from "vite-plus/test";

import { jsonStripNulls } from "./jsonStripNulls";

type OutputOf<Value> = Value extends Expression<infer Output> ? Output : never;

// A key that can be null becomes optional without null, and the others stay.
const stripped = jsonStripNulls(sql<{ id: Nullable<string>; kind: "instance" | "workspace" }>`json_build_object()`);

expectTypeOf<OutputOf<typeof stripped>>().toEqualTypeOf<{ id?: string; kind: "instance" | "workspace" }>();

// Nulls go from nested objects and arrays, but a null array item stays.
const nested = jsonStripNulls(
  sql<{ items: Nullable<{ a: Nullable<number> }>[]; nested: { b: Nullable<string>; c: boolean } }>`json_build_object()`
);

expectTypeOf<OutputOf<typeof nested>>().toEqualTypeOf<{
  items: Nullable<{ a?: number }>[];
  nested: { b?: string; c: boolean };
}>();
