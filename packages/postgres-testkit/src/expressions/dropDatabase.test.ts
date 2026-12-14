import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from "kysely";
import { describe, expect, it } from "vite-plus/test";

import { dropDatabase } from "./dropDatabase";

const admin = new Kysely<unknown>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (db) => new PostgresIntrospector(db),
    createQueryCompiler: () => new PostgresQueryCompiler()
  }
});

describe("dropDatabase", () => {
  it("compiles the name as an identifier, never a parameter", () => {
    const { parameters, sql } = dropDatabase({ name: "t_abc" }).compile(admin);

    expect(sql).toBe('drop database "t_abc" with (force)');
    expect(parameters).toStrictEqual([]);
  });
});
