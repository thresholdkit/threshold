import type { TenantBinding } from "./storageHooks";

// Without a tenant named in `bind` or `catalogLock`, the binding takes no tenant: `null`.
export const defineTenantBinding = <TenantRef = null>(binding: TenantBinding<TenantRef>): TenantBinding<TenantRef> =>
  binding;
