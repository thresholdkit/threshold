import type { MigrationProvider } from "kysely/migration";

import { expectTypeOf } from "vite-plus/test";

import { componentTenancies, defineComponentDescriptor } from "./componentDescriptor";

const provider: MigrationProvider = { getMigrations: async () => ({}) };

const boards = defineComponentDescriptor({
  name: "boards",
  provider,
  schema: "boards",
  tenancy: componentTenancies.scoped
});

export const exactTypes = () => {
  expectTypeOf(boards.name).toEqualTypeOf<"boards">();
  expectTypeOf(boards.schema).toEqualTypeOf<"boards">();
  expectTypeOf(boards.tenancy).toEqualTypeOf<"scoped">();
};

export const limitedUpdates = defineComponentDescriptor({
  name: "boards",
  provider,
  schema: "boards",
  tenancy: componentTenancies.instance,
  updatableColumns: { cards: ["title"], events: [] }
});
