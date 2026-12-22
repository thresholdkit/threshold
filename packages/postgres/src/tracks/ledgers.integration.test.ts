// The `_migrations` suffix filter reads the real pg_catalog.pg_tables listing, which a mock cannot reproduce.
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { type Kysely } from "kysely";
import { describe, expect, it } from "vite-plus/test";

import { LEDGER_SCHEMA, readLedgers } from "./ledgers";

type LedgerTables = Record<string, { name: string }>;

const createLedgerTable = async ({ db, table }: { db: Kysely<unknown>; table: string }) => {
  await db.schema
    .withSchema(LEDGER_SCHEMA)
    .createTable(table)
    .addColumn("name", "varchar(255)", (column) => column.notNull())
    .addPrimaryKeyConstraint(`${table}_pkey`, ["name"])
    .execute();
};

const insertApplied = async ({ db, names, table }: { db: Kysely<unknown>; names: string[]; table: string }) => {
  await db
    .withTables<LedgerTables>()
    .withSchema(LEDGER_SCHEMA)
    .insertInto(table)
    .values(names.map((name) => ({ name })))
    .execute();
};

describe("readLedgers against Postgres", () => {
  it("excludes the lock table through the _migrations suffix filter", async () => {
    await withTestDatabase(async ({ db }) => {
      await db.schema.createSchema(LEDGER_SCHEMA).execute();
      await createLedgerTable({ db, table: "engine_migrations" });
      await createLedgerTable({ db, table: "engine_migrations_lock" });

      const ledgers = await readLedgers({ db });

      expect([...ledgers.keys()]).toStrictEqual(["engine"]);
    });
  });

  it("matches the suffix literally, so a LIKE wildcard in the name does not count", async () => {
    await withTestDatabase(async ({ db }) => {
      await db.schema.createSchema(LEDGER_SCHEMA).execute();
      await createLedgerTable({ db, table: "engine_migrations" });
      await createLedgerTable({ db, table: "xmigrations" });
      await createLedgerTable({ db, table: "x_migrations_lock" });

      const ledgers = await readLedgers({ db });

      expect([...ledgers.keys()]).toStrictEqual(["engine"]);
    });
  });

  it("counts an empty ledger table as present", async () => {
    await withTestDatabase(async ({ db }) => {
      await db.schema.createSchema(LEDGER_SCHEMA).execute();
      await createLedgerTable({ db, table: "engine_migrations" });

      const ledgers = await readLedgers({ db });

      expect(ledgers.get("engine")).toStrictEqual([]);
    });
  });

  it("returns track names in code-unit order", async () => {
    await withTestDatabase(async ({ db }) => {
      await db.schema.createSchema(LEDGER_SCHEMA).execute();
      await createLedgerTable({ db, table: "b_migrations" });
      await createLedgerTable({ db, table: "B_migrations" });
      await createLedgerTable({ db, table: "a_migrations" });
      await insertApplied({ db, names: ["1_first"], table: "a_migrations" });

      const ledgers = await readLedgers({ db });

      expect([...ledgers.keys()]).toStrictEqual(["B", "a", "b"]);
      expect(ledgers.get("a")).toStrictEqual(["1_first"]);
    });
  });
});
