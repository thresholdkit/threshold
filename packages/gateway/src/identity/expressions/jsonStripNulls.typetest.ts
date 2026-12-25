import { type Expression, sql } from "kysely";
import { expectTypeOf } from "vite-plus/test";

import { jsonStripNulls } from "./jsonStripNulls";

type OutputOf<Value> = Value extends Expression<infer Output> ? Output : never;

// A key that can be null becomes optional without null, and the others stay.
const stripped = jsonStripNulls(sql<{ id: string | null; kind: "instance" | "workspace" }>`json_build_object()`);

expectTypeOf<OutputOf<typeof stripped>>().toEqualTypeOf<{ id?: string; kind: "instance" | "workspace" }>();

// Nulls go from nested objects and arrays, but a null array item stays.
const nested = jsonStripNulls(
  sql<{ items: ({ a: number | null } | null)[]; nested: { b: string | null; c: boolean } }>`json_build_object()`
);

expectTypeOf<OutputOf<typeof nested>>().toEqualTypeOf<{
  items: ({ a?: number } | null)[];
  nested: { b?: string; c: boolean };
}>();
