// Only a server shows that the empty object and the aggregate have one type, and what the driver makes of it.
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { type Nullable } from "@thresholdkit/utilities";
import { describe, expect } from "vite-plus/test";

import { jsonObjectAgg } from "./jsonObjectAgg";

type Tables = { boards: { name: string; owner: Nullable<string>; size: number } };

describe("jsonObjectAgg against Postgres", () => {
  itWithDatabase("makes one object of two columns, and {} for no rows", async ({ database: { db } }) => {
    await db.schema
      .createTable("boards")
      .addColumn("name", "text", (column) => column.notNull())
      .addColumn("owner", "text")
      .addColumn("size", "integer", (column) => column.notNull())
      .execute();
    const boards = db.$extendTables<Tables>();
    const read = () =>
      boards
        .selectFrom("boards")
        .select((eb) => [
          jsonObjectAgg({ key: eb.ref("name"), value: eb.ref("owner") }).as("owners"),
          jsonObjectAgg({ key: eb.ref("name"), value: eb.ref("size") }).as("sizes")
        ])
        .executeTakeFirstOrThrow();

    expect(await read()).toStrictEqual({ owners: {}, sizes: {} });

    await boards
      .insertInto("boards")
      .values([
        { name: "roadmap", owner: "anna", size: 1 },
        { name: "backlog", owner: null, size: 2 }
      ])
      .execute();

    expect(await read()).toStrictEqual({
      owners: { backlog: null, roadmap: "anna" },
      sizes: { backlog: 2, roadmap: 1 }
    });
  });
});
