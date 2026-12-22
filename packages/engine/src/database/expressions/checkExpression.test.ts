import { describe, expect, it } from "vite-plus/test";

import { createDummyDb } from "../../testing/dummyDb.testUtils";
import { buildCheckExpression } from "./checkExpression";

const db = createDummyDb();

describe("buildCheckExpression", () => {
  it("inlines string literals", () => {
    const check = buildCheckExpression(({ eb, literal }) => eb("key", "~", literal("x")));

    const { parameters, sql } = db.schema
      .createTable("t")
      .addColumn("key", "text")
      .addCheckConstraint("t_key_check", check)
      .compile();

    expect(sql).toContain(`check ("key" ~ 'x')`);
    expect(parameters).toStrictEqual([]);
  });
});
