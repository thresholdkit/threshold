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
