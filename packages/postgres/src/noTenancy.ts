import type { TenancyPolicy } from "./tenancyPolicy";

import { lockClasses, lockKeyOf } from "./lockRegistry";

const NO_TENANCY_CATALOG_KEY_ID = 0;

const catalogLockKey = lockKeyOf({ id: NO_TENANCY_CATALOG_KEY_ID, lockClass: lockClasses.catalog });

export const noTenancy: TenancyPolicy<null> = {
  bind: async ({ tx }) => tx,
  catalogLock: () => catalogLockKey,
  name: "noTenancy",
  wrapMigrations: (provider) => provider
};
