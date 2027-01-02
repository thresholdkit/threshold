// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import type { MigrationProvider } from "kysely/migration";

import { componentTenancies, defineComponentDescriptor } from "./componentDescriptor";

const provider: MigrationProvider = { getMigrations: async () => ({}) };

export const unknownMember = defineComponentDescriptor({
  name: "boards",
  // @ts-expect-error a track has no member named owner
  owner: "someone",
  provider,
  schema: "boards",
  tenancy: componentTenancies.instance
});

export const wrongTenancy = defineComponentDescriptor({
  name: "boards",
  provider,
  schema: "boards",
  // @ts-expect-error a tenancy is instance or scoped
  tenancy: "shared"
});

// One policy per line: the refusal names every key of the policy on that line, so one directive covers it.
export const whereNullOnAColumn = defineComponentDescriptor({
  name: "boards",
  namedRows: {
    schema: "boards",
    tables: {
      // @ts-expect-error a column policy has no whereNull: only a flag is limited by one
      cards: [{ column: "id", command: "all", named: "b", type: "uuid", whereNull: "x", writesAlsoMatch: [] }]
    }
  },
  provider,
  schema: "boards",
  tenancy: componentTenancies.instance
});

export const namedRowTypo = defineComponentDescriptor({
  name: "boards",
  // @ts-expect-error the track member is namedRows, not namedRow
  namedRow: { schema: "boards", tables: {} },
  provider,
  schema: "boards",
  tenancy: componentTenancies.instance
});

export const unknownProviderMember = defineComponentDescriptor({
  name: "boards",
  provider: {
    getMigrations: async () => ({}),
    // @ts-expect-error a migration provider has only getMigrations
    migrations: {}
  },
  schema: "boards",
  tenancy: componentTenancies.instance
});

export const updatableColumnsTypo = defineComponentDescriptor({
  name: "boards",
  provider,
  schema: "boards",
  tenancy: componentTenancies.instance,
  // @ts-expect-error the track member is updatableColumns, not updateableColumns
  updateableColumns: { cards: ["title"] }
});

export const columnsNotInAList = defineComponentDescriptor({
  name: "boards",
  provider,
  schema: "boards",
  tenancy: componentTenancies.instance,
  // @ts-expect-error the columns of a table are a list
  updatableColumns: { cards: "title" }
});
