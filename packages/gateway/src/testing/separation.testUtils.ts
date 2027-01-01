import { catalogLockKey, defineTenantBinding, defineTrackScoping } from "@thresholdkit/postgres";

import type { TenantSeparation } from "../tenancy/defineTenancy";

const TENANCY_SCHEMA = "tenancy_fixture";

const scoping = defineTrackScoping({
  track: {
    name: "tenancy_fixture",
    provider: { getMigrations: async () => ({}) },
    schema: TENANCY_SCHEMA,
    tenancy: "instance"
  },
  wrapMigrations: (provider) => provider
});

export const separationOf = <const Field extends string>({
  fields
}: {
  fields: Readonly<Record<Field, true>>;
}): TenantSeparation<Field> => ({
  binding: defineTenantBinding<Readonly<Record<Field, string>>>({
    bind: async ({ tx }) => tx,
    catalogLock: () => catalogLockKey
  }),
  fields,
  scoping
});
