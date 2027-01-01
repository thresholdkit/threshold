import type { TenantBinding } from "./storageHooks";

// Without a tenant named in `bind` or `catalogLock`, the binding takes no tenant: `null`.
// NoInfer: the type the binding is assigned to must not name the tenant for it.
export const defineTenantBinding = <TenantRef = null>(
  binding: TenantBinding<TenantRef>
): TenantBinding<NoInfer<TenantRef>> => binding;
