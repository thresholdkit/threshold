import {
  type Expression,
  Kysely,
  DummyDriver,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler
} from "kysely";
import { describe, expectTypeOf, it } from "vite-plus/test";

import { array } from "./array";

type Schema = { permissions: { name: string; scope: string } };

type OutputOf<Value> = Value extends Expression<infer Output> ? Output : never;

const db = new Kysely<Schema>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (kysely) => new PostgresIntrospector(kysely),
    createQueryCompiler: () => new PostgresQueryCompiler()
  }
});

describe("array", () => {
  it("types the result as an array of the selected column", () => {
    const names = array(db.selectFrom("permissions").select("permissions.name"));

    expectTypeOf<OutputOf<typeof names>>().toEqualTypeOf<string[]>();
  });
});
