import type { EngineDB } from "../database/engineDb";
import type { EngineStorage, TenantTransaction } from "../runtime/storagePort";

type ScopeArgs<TenantRef> = Parameters<EngineStorage<TenantRef>["tenantScoped"]>[0];
type Scope<TenantRef> = Omit<ScopeArgs<TenantRef>, "work">;

export type StorageDouble<TenantRef> = {
  storage: EngineStorage<TenantRef>;
  scopes: Scope<TenantRef>[];
  tx: TenantTransaction<EngineDB>;
  commitCount: () => number;
  rollbackCount: () => number;
};

// Stands in for a Kysely transaction; the dispatcher only forwards it, so no query runs.
const SENTINEL_TX = Object.freeze({ sentinel: true }) as unknown as TenantTransaction<EngineDB>;

type StorageDoubleHooks = {
  // Awaited after work resolves and before the commit settles.
  beforeCommitSettles?: () => Promise<void>;
  // Awaited after work rejects and before the rollback settles.
  beforeRollbackSettles?: () => Promise<void>;
};

export const createStorageDouble = <TenantRef>({
  beforeCommitSettles,
  beforeRollbackSettles
}: StorageDoubleHooks = {}): StorageDouble<TenantRef> => {
  const scopes: Scope<TenantRef>[] = [];
  let commits = 0;
  let rollbacks = 0;

  const tenantScoped: EngineStorage<TenantRef>["tenantScoped"] = async ({ work, ...scope }) => {
    scopes.push(scope);

    try {
      const result = await work(SENTINEL_TX);

      await beforeCommitSettles?.();
      commits += 1;

      return result;
    } catch (error) {
      await beforeRollbackSettles?.();
      rollbacks += 1;
      throw error;
    }
  };

  return {
    commitCount: () => commits,
    rollbackCount: () => rollbacks,
    scopes,
    storage: { tenantScoped },
    tx: SENTINEL_TX
  };
};
