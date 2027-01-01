// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import type { Transaction } from "kysely";

import type { TenantBinding } from "./storageHooks";

import { catalogLockKey } from "../locks/constantLockKeys";
import { defineTenantBinding } from "./defineTenantBinding";

export const bindReturnsNoTransaction = defineTenantBinding({
  // @ts-expect-error bind must return the transaction it was given, or a new one from it
  bind: async () => 1,
  catalogLock: () => catalogLockKey
});

export const tenantsDisagree = defineTenantBinding({
  bind: async <Database>({ tx }: { tenant: { id: number }; tx: Transaction<Database> }) => tx,
  // @ts-expect-error bind and catalogLock name the same tenant reference
  catalogLock: (_tenant: { id: string }) => catalogLockKey
});

export const catalogLockIsNoLockKey = defineTenantBinding({
  bind: async ({ tx }) => tx,
  // @ts-expect-error catalogLock returns a LockKey, which only the create functions make
  catalogLock: () => [1, 2]
});

// The expected type does not name the tenant: a binding that names none is TenantBinding<null>.
// @ts-expect-error a binding that names no tenant cannot be given a tenant type
export const namesNoTenantButIsAssignedOne: TenantBinding<{ workspaceId: string }> = defineTenantBinding({
  bind: async ({ tx }) => tx,
  catalogLock: () => catalogLockKey
});
