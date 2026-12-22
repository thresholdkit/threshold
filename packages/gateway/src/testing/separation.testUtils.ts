import { type TrackScoping, catalogLockKey } from "@thresholdkit/postgres";

import type { TenantSeparation } from "../tenancy/defineTenancy";

const scoping = {
  track: {
    name: "tenancy_fixture",
    provider: { getMigrations: async () => ({}) },
    schema: "tenancy_fixture",
    tenancy: "instance"
  },
  wrapMigrations: (provider) => provider
} as const satisfies TrackScoping;

export const separationOf = <const Field extends string>({
  fields
}: {
  fields: Readonly<Record<Field, true>>;
}): TenantSeparation<Field> => ({
  binding: { bind: async ({ tx }) => tx, catalogLock: () => catalogLockKey },
  fields,
  scoping
});
