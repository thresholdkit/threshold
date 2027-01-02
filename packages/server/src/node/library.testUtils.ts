// An app of one track with two tables, for starts that declare which columns the server may update.
import { tenancy } from "@thresholdkit/community";
import { defineComposition, defineModule, INSTANCE_KIND, instanceOnly } from "@thresholdkit/gateway";
import { type ComponentDescriptor, componentTenancies } from "@thresholdkit/postgres";
import { type Kysely } from "kysely";

export const LIBRARY_SCHEMA = "library";

export type Book = { id: number; note: string; title: string };
type LibraryTables = { books: Book; shelves: { id: number; label: string } };

export const libraryOf = (db: Kysely<unknown>) => db.withTables<LibraryTables>().withSchema(LIBRARY_SCHEMA);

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
export const libraryWith = ({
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
