import type { EngineDB } from "../database/engineDb";
import type { InstanceGate, TenantTransaction } from "../runtime/storagePort";
import type { ApplyStore } from "./applyStore";

import { carryManifests } from "../catalog/carryManifests";
import { readLedger } from "../catalog/catalogQueries";

export const createKyselyApplyStore = ({
  instanceGate,
  tx
}: {
  instanceGate: InstanceGate;
  tx: TenantTransaction<EngineDB>;
}): ApplyStore => ({
  openVersion: async ({ carryFrom, checksum, migrationName, version }) => {
    await tx.insertInto("catalog_versions").values({ checksum, migration_name: migrationName, version }).execute();

    if (carryFrom !== null) {
      await carryManifests({ from: carryFrom, to: version, tx });
    }
  },
  readLedger: () => readLedger(tx),
  tryCatalogLock: () => tx.tryCatalogLock(),
  tryInstanceGate: () => instanceGate.tryShared({ tx })
});
