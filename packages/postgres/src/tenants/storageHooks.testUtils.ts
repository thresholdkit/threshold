import { catalogLockKey } from "../locks/constantLockKeys";
import { defineTenantBinding } from "./defineTenantBinding";

export const passthroughBinding = defineTenantBinding({
  bind: async ({ tx }) => tx,
  catalogLock: () => catalogLockKey
});
