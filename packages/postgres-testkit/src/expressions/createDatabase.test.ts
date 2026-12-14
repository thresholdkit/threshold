import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from "kysely";
import { describe, expect, it } from "vite-plus/test";

import { createDatabase } from "./createDatabase";

const admin = new Kysely<unknown>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (db) => new PostgresIntrospector(db),
    createQueryCompiler: () => new PostgresQueryCompiler()
  }
});

describe("createDatabase", () => {
  it("compiles the name as an identifier, never a parameter", () => {
    const { parameters, sql } = createDatabase({ name: "t_abc" }).compile(admin);

    expect(sql).toBe('create database "t_abc"');
    expect(parameters).toStrictEqual([]);
  });
});
