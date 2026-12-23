import { type Expression, sql } from "kysely";
import { describe, expectTypeOf, it } from "vite-plus/test";

import { jsonStripNulls } from "./jsonStripNulls";

type OutputOf<Value> = Value extends Expression<infer Output> ? Output : never;

describe("jsonStripNulls", () => {
  it("makes a key that can be null optional without null, and keeps the others", () => {
    const stripped = jsonStripNulls(sql<{ id: string | null; kind: "instance" | "workspace" }>`json_build_object()`);

    expectTypeOf<OutputOf<typeof stripped>>().toEqualTypeOf<{ id?: string; kind: "instance" | "workspace" }>();
  });

  it("strips nulls inside nested objects and arrays, but keeps null array items", () => {
    const stripped = jsonStripNulls(
      sql<{ items: ({ a: number | null } | null)[]; nested: { b: string | null; c: boolean } }>`json_build_object()`
    );

    expectTypeOf<OutputOf<typeof stripped>>().toEqualTypeOf<{
      items: ({ a?: number } | null)[];
      nested: { b?: string; c: boolean };
    }>();
  });
});
