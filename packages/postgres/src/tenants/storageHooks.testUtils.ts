import type { TenantBinding } from "./storageHooks";

import { catalogLockKey } from "../locks/constantLockKeys";

export const passthroughBinding: TenantBinding<null> = {
  bind: async ({ tx }) => tx,
  catalogLock: () => catalogLockKey
};
