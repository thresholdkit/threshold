import type { EngineDB } from "../engineDb";
import type { EngineStorage, TenantTransaction } from "../storagePort";

type ScopeArgs<TenantRef> = Parameters<EngineStorage<TenantRef>["tenantScoped"]>[0];
type Scope<TenantRef> = Omit<ScopeArgs<TenantRef>, "work">;

export type StorageDouble<TenantRef> = {
  storage: EngineStorage<TenantRef>;
  scopes: Scope<TenantRef>[];
  tx: TenantTransaction<EngineDB>;
  rollbackCount: () => number;
};

// Stands in for a Kysely transaction; the dispatcher only forwards it, so no query runs.
const SENTINEL_TX = Object.freeze({ sentinel: true }) as unknown as TenantTransaction<EngineDB>;

export const createStorageDouble = <TenantRef>(): StorageDouble<TenantRef> => {
  const scopes: Scope<TenantRef>[] = [];
  let rollbacks = 0;

  const tenantScoped: EngineStorage<TenantRef>["tenantScoped"] = async ({ work, ...scope }) => {
    scopes.push(scope);

    try {
      return await work(SENTINEL_TX);
    } catch (error) {
      rollbacks += 1;
      throw error;
    }
  };

  return {
    rollbackCount: () => rollbacks,
    scopes,
    storage: { tenantScoped },
    tx: SENTINEL_TX
  };
};
