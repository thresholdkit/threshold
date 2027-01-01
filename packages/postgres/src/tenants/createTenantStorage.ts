import { type EngineDB, type EngineStorage, tenantIsolationLevels } from "@thresholdkit/engine";
import { Kysely, PostgresDialect } from "kysely";

import { type RuntimePool } from "../connections/pools";
import { advisoryLockModes, tryTransactionLock } from "../locks/advisoryLocks";
import { commitWhenOk } from "../transactions/commitWhenOk";
import { setConstraints } from "./expressions/setConstraints";
import { type TenantBinding, bindLocks } from "./storageHooks";

const STATEMENT_TIMEOUT_SETTING = "statement_timeout";

export const createTenantStorage = <TenantRef>({
  binding,
  pool,
  schema
}: {
  binding: TenantBinding<TenantRef>;
  pool: RuntimePool;
  schema: string;
}): EngineStorage<TenantRef> => {
  const db = new Kysely<EngineDB>({ dialect: new PostgresDialect({ pool }) }).withSchema(schema);

  return {
    tenantScoped: async ({ accessMode, isolation = tenantIsolationLevels.readCommitted, tenant, timeoutMs, work }) => {
      const isolated = db.transaction().setIsolationLevel(isolation);
      const builder = accessMode === undefined ? isolated : isolated.setAccessMode(accessMode);

      return commitWhenOk({
        builder,
        work: async (tx) => {
          if (timeoutMs !== undefined) {
            await tx
              .selectNoFrom((eb) =>
                eb
                  .fn<string>("set_config", [
                    eb.val(STATEMENT_TIMEOUT_SETTING),
                    eb.val(String(timeoutMs)),
                    eb.val(true)
                  ])
                  .as("timeout")
              )
              .execute();
          }

          const bound = await binding.bind({ lock: bindLocks.shared, tenant, tx });

          return work({
            deleteFrom: bound.deleteFrom.bind(bound),
            fn: bound.fn,
            insertInto: bound.insertInto.bind(bound),
            selectFrom: bound.selectFrom.bind(bound),
            selectNoFrom: bound.selectNoFrom.bind(bound),
            setConstraints: (mode) => setConstraints({ mode, tx: bound }),
            tryCatalogLock: () =>
              tryTransactionLock({ key: binding.catalogLock(tenant), mode: advisoryLockModes.exclusive, tx: bound }),
            updateTable: bound.updateTable.bind(bound)
          });
        }
      });
    }
  };
};
