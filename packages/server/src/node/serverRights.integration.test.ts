// What the server's login may update after a start, when a track declares the columns: asked with the login's own
// connection, so that PostgreSQL decides.
import { createDb } from "@thresholdkit/boot";
import { tenancy } from "@thresholdkit/community";
import { defineComposition, defineModule, INSTANCE_KIND, instanceOnly } from "@thresholdkit/gateway";
import {
  type ComponentDescriptor,
  componentTenancies,
  migrateTracks,
  prepareStorage,
  reconcileModes,
  serverRightsLockKey,
  waitTransactionLock
} from "@thresholdkit/postgres";
import { countLockWaiters } from "@thresholdkit/postgres-testkit";
import { type Kysely } from "kysely";
import { assert, describe, expect, vi } from "vite-plus/test";

import { itWithStart, resetExitCodeAfterEach, variablesOf } from "./startServer.testUtils";

const LIBRARY_SCHEMA = "library";
const INSUFFICIENT_PRIVILEGE = { code: "42501" };

type Book = { id: number; note: string; title: string };
type LibraryTables = { books: Book; shelves: { id: number; label: string } };

const libraryOf = (db: Kysely<unknown>) => db.withTables<LibraryTables>().withSchema(LIBRARY_SCHEMA);

const createTables = async (db: Kysely<unknown>) => {
  await db.schema.createSchema(LIBRARY_SCHEMA).execute();
  const schema = db.schema.withSchema(LIBRARY_SCHEMA);

  await schema
    .createTable("books")
    .addColumn("id", "integer", (column) => column.primaryKey())
    .addColumn("title", "text", (column) => column.notNull())
    .addColumn("note", "text", (column) => column.notNull())
    .execute();
  await schema
    .createTable("shelves")
    .addColumn("id", "integer", (column) => column.primaryKey())
    .addColumn("label", "text", (column) => column.notNull())
    .execute();
};

const dropShelves = async (db: Kysely<unknown>) => {
  await db.schema.withSchema(LIBRARY_SCHEMA).dropTable("shelves").execute();
};

// An app with one track of two tables. `newer` is a later version of it, whose second migration drops a table.
const libraryWith = ({
  newer = false,
  updatableColumns
}: {
  newer?: boolean;
  updatableColumns?: ComponentDescriptor["updatableColumns"];
}) =>
  defineComposition({
    modules: [
      defineModule({
        name: "library",
        scopeKinds: [INSTANCE_KIND],
        track: {
          name: "library",
          provider: {
            getMigrations: async () => ({
              "1_library": { up: createTables },
              ...(newer && { "2_without_shelves": { up: dropShelves } })
            })
          },
          schema: LIBRARY_SCHEMA,
          tenancy: componentTenancies.instance,
          updatableColumns
        }
      })
    ],
    structure: instanceOnly,
    tenancy
  });

// A start with two logins, on a library that has one book and one shelf.
const itWithLibrary = itWithStart.extend<{
  serverDb: Kysely<unknown>;
  startLibrary: (library?: Parameters<typeof libraryWith>[0]) => Promise<string>;
}>({
  serverDb: async ({ serverLogin }, use) => {
    const db = createDb({ connection: { ...serverLogin, ssl: false }, password: async () => serverLogin.password });

    try {
      await use(db);
    } finally {
      await db.destroy();
    }
  },
  startLibrary: async ({ database, serverLogin, start }, use) =>
    use(async (library = {}) => {
      const { output, server } = await start({
        app: libraryWith(library),
        variables: variablesOf({ maintenance: database.connection, server: serverLogin })
      });
      assert(server, output());

      return output();
    })
});

const addRows = async (db: Kysely<unknown>) => {
  await libraryOf(db).insertInto("books").values({ id: 1, note: "new", title: "Tides" }).execute();
  await libraryOf(db).insertInto("shelves").values({ id: 1, label: "north" }).execute();
};

const updateBook = async ({ column, db }: { column: keyof Book; db: Kysely<unknown> }) =>
  libraryOf(db)
    .updateTable("books")
    .set((eb) => ({ [column]: eb.ref(column) }))
    .execute();

const lockBooks = async (db: Kysely<unknown>) => libraryOf(db).selectFrom("books").select("id").forUpdate().execute();

const columns = ["id", "title", "note"] as const;

// Runs `meanwhile` while `start` waits to give the rights, then lets it go on.
const whileAStartWaitsForTheRights = async <Result>({
  db,
  meanwhile,
  start
}: {
  db: Kysely<unknown>;
  meanwhile: () => Promise<unknown>;
  start: () => Promise<Result>;
}) => {
  // Stands for a server that is giving the rights, which holds the lock while it does.
  const holder = await db.startTransaction().execute();
  await waitTransactionLock({ key: serverRightsLockKey, tx: holder });
  const starting = start();

  try {
    await vi.waitFor(
      async () => {
        expect(await countLockWaiters({ db, lockType: "advisory" })).toBe(1);
      },
      { timeout: 10_000 }
    );
    await meanwhile();
  } finally {
    await holder.rollback().execute();
    // Also when something above failed, so that the server is there to be stopped.
    await starting.catch(() => undefined);
  }

  return starting;
};

resetExitCodeAfterEach();

describe("a table whose updatable columns a track lists", () => {
  const titleOnly = { updatableColumns: { books: ["title"] } };

  itWithLibrary("lets the server update a listed column", async ({ serverDb, startLibrary }) => {
    await startLibrary(titleOnly);
    await addRows(serverDb);

    await libraryOf(serverDb).updateTable("books").set({ title: "Reefs" }).execute();

    expect(await libraryOf(serverDb).selectFrom("books").select("title").execute()).toStrictEqual([{ title: "Reefs" }]);
  });

  itWithLibrary.for(["id", "note"] as const)(
    "refuses an update of the unlisted column %s",
    async (column, { serverDb, startLibrary }) => {
      await startLibrary(titleOnly);

      await expect(updateBook({ column, db: serverDb })).rejects.toMatchObject(INSUFFICIENT_PRIVILEGE);
    }
  );

  itWithLibrary("still lets the server insert, lock, read and delete rows", async ({ serverDb, startLibrary }) => {
    await startLibrary(titleOnly);
    await addRows(serverDb);

    expect(await lockBooks(serverDb)).toStrictEqual([{ id: 1 }]);
    await libraryOf(serverDb).deleteFrom("books").execute();
    expect(await libraryOf(serverDb).selectFrom("books").selectAll().execute()).toStrictEqual([]);
  });

  itWithLibrary("leaves the other tables of the track updatable whole", async ({ serverDb, startLibrary }) => {
    await startLibrary(titleOnly);
    await addRows(serverDb);

    await libraryOf(serverDb).updateTable("shelves").set({ id: 2, label: "south" }).execute();

    expect(await libraryOf(serverDb).selectFrom("shelves").selectAll().execute()).toStrictEqual([
      { id: 2, label: "south" }
    ]);
  });

  itWithLibrary.for(columns)(
    "with an empty list refuses an update of %s",
    async (column, { serverDb, startLibrary }) => {
      await startLibrary({ updatableColumns: { books: [] } });

      await expect(updateBook({ column, db: serverDb })).rejects.toMatchObject(INSUFFICIENT_PRIVILEGE);
    }
  );

  itWithLibrary("with an empty list refuses a locking read", async ({ serverDb, startLibrary }) => {
    await startLibrary({ updatableColumns: { books: [] } });

    await expect(lockBooks(serverDb)).rejects.toMatchObject(INSUFFICIENT_PRIVILEGE);
  });
});

describe("the rights that an earlier start gave", () => {
  itWithLibrary.for([
    { column: "note", earlier: { books: ["title", "note"] }, later: { books: ["title"] }, what: "a shorter list" },
    { column: "title", earlier: { books: ["title"] }, later: { books: [] }, what: "an empty list" },
    { column: "title", earlier: undefined, later: { books: ["note"] }, what: "a first list" }
  ] as const)(
    "are taken back by a start with $what",
    async ({ column, earlier, later }, { serverDb, startLibrary }) => {
      await startLibrary({ updatableColumns: earlier });
      await updateBook({ column, db: serverDb });

      await startLibrary({ updatableColumns: later });

      await expect(updateBook({ column, db: serverDb })).rejects.toMatchObject(INSUFFICIENT_PRIVILEGE);
    }
  );
});

const absentNames: { code: string; updatableColumns: ComponentDescriptor["updatableColumns"]; what: string }[] = [
  { code: "42P01", updatableColumns: { magazines: ["title"] }, what: "a table" },
  { code: "42P01", updatableColumns: { magazines: [] }, what: "a table with an empty list" },
  { code: "42703", updatableColumns: { books: ["subtitle"] }, what: "a column" }
];

describe("a list that names what is not there", () => {
  itWithStart.for(absentNames)(
    "stops the start: $what",
    async ({ code, updatableColumns }, { database, serverLogin, start }) => {
      const { output, server } = await start({
        app: libraryWith({ updatableColumns }),
        variables: variablesOf({ maintenance: database.connection, server: serverLogin })
      });

      expect(server).toBeUndefined();
      expect(process.exitCode).toBe(1);
      expect(output()).toContain(`the start failed: ${code}`);
    }
  );

  itWithLibrary("changes no right", async ({ database, serverDb, serverLogin, start, startLibrary }) => {
    await startLibrary({ updatableColumns: { books: ["title"] } });

    const { server } = await start({
      app: libraryWith({ updatableColumns: { books: ["title", "note"], magazines: [] } }),
      variables: variablesOf({ maintenance: database.connection, server: serverLogin })
    });

    expect(server).toBeUndefined();
    await expect(updateBook({ column: "note", db: serverDb })).rejects.toMatchObject(INSUFFICIENT_PRIVILEGE);
  });
});

describe("a server that is older than the database", () => {
  itWithLibrary(
    "starts and leaves the rights as the newer version set them",
    async ({ serverDb, serverLogin, startLibrary }) => {
      await startLibrary({ newer: true, updatableColumns: { books: ["title"] } });

      // The older version would widen the books and names a table that is gone.
      const output = await startLibrary({ updatableColumns: { books: ["title", "note"], shelves: ["label"] } });

      expect(output).toContain(`Gave ${serverLogin.user} no rights: the database is newer than this version.`);
      expect(output).not.toContain("the rights of a server");
      await expect(updateBook({ column: "note", db: serverDb })).rejects.toMatchObject(INSUFFICIENT_PRIVILEGE);
    }
  );
});

describe("a database that changes while a start waits to give the rights", () => {
  itWithLibrary(
    "is given no rights once a newer version has migrated it",
    async ({ database, serverDb, serverLogin, startLibrary }) => {
      // The rights as the newer version narrows them.
      await startLibrary({ updatableColumns: { books: ["title"] } });

      const output = await whileAStartWaitsForTheRights({
        db: database.db,
        meanwhile: async () => {
          const migrated = await prepareStorage({
            components: libraryWith({ newer: true }).tracks,
            db: database.db,
            mode: reconcileModes.apply,
            scoping: null
          });
          assert(migrated.ok);
        },
        start: async () => startLibrary()
      });

      await expect(updateBook({ column: "note", db: serverDb })).rejects.toMatchObject(INSUFFICIENT_PRIVILEGE);
      expect(output).toContain(`Gave ${serverLogin.user} no rights: the database is newer than this version.`);
      expect(output).not.toContain("the rights of a server");
    }
  );

  itWithLibrary(
    "is refused and given no rights when its ledgers no longer fit",
    async ({ database, serverDb, serverLogin, start }) => {
      const app = libraryWith({});
      await start({ app, variables: variablesOf({ server: database.connection }) });

      const { output, server } = await whileAStartWaitsForTheRights({
        db: database.db,
        // The ledger of a tenancy with storage of its own, which this app does not have.
        meanwhile: async () =>
          migrateTracks({
            db: database.db,
            tracks: [
              {
                name: "tenancy_test",
                provider: { getMigrations: async () => ({}) },
                schema: "tenancy_test",
                tenancy: componentTenancies.instance
              }
            ]
          }),
        start: async () =>
          start({ app, variables: variablesOf({ maintenance: database.connection, server: serverLogin }) })
      });

      expect(server).toBeUndefined();
      expect(output()).toContain("storage_policy_mismatch (tenancy_test)");
      await expect(lockBooks(serverDb)).rejects.toMatchObject(INSUFFICIENT_PRIVILEGE);
    }
  );
});
