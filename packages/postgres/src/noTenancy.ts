import type { TenancyPolicy } from "./tenancyPolicy";

import { noTenancyCatalogLockKey } from "./constantLockKeys";

export const noTenancy: TenancyPolicy<null> = {
  bind: async ({ tx }) => tx,
  catalogLock: () => noTenancyCatalogLockKey,
  name: "noTenancy",
  wrapMigrations: (provider) => provider
};
