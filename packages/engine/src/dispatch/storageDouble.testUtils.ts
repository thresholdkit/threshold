import type { EngineDB } from "../engineDb";
import type { EngineStorage, TenantIsolation, TenantTransaction } from "../storagePort";

type Scope<Ref> = { tenant: Ref; isolation?: TenantIsolation; readOnly?: boolean; timeoutMs?: number };
type ScopeArgs<Ref, Result> = Scope<Ref> & { work: (tx: TenantTransaction<EngineDB>) => Promise<Result> };

export type StorageDouble<Ref> = {
  storage: EngineStorage<Ref>;
  scopes: Scope<Ref>[];
  tx: TenantTransaction<EngineDB>;
  rollbackCount: () => number;
};

// Stands in for a Kysely transaction; the dispatcher only forwards it, so no query runs.
const SENTINEL_TX = Object.freeze({ sentinel: true }) as unknown as TenantTransaction<EngineDB>;

export const createStorageDouble = <Ref>(): StorageDouble<Ref> => {
  const scopes: Scope<Ref>[] = [];
  let rollbacks = 0;

  const tenantScoped = async <Result>({ work, ...scope }: ScopeArgs<Ref, Result>): Promise<Result> => {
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
