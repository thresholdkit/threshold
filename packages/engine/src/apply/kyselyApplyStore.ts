import type { EngineDB } from "../database/engineDb";
import type { ApplyStore } from "./applyStore";

import { carryManifests } from "../catalog/carryManifests";
import { readLedger } from "../catalog/catalogQueries";
import { readCatalogModel } from "../catalog/readCatalogModel";
import { writeOp } from "../catalog/writeOp";
import { type InstanceGate, type TenantTransaction, constraintModes } from "../runtime/storagePort";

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
  readCatalog: ({ version }) => readCatalogModel({ tx, version }),
  readLedger: () => readLedger(tx),
  settleConstraints: async () => {
    await tx.setConstraints(constraintModes.immediate);
    await tx.setConstraints(constraintModes.deferred);
  },
  tryCatalogLock: () => tx.tryCatalogLock(),
  tryInstanceGate: () => instanceGate.tryShared({ tx }),
  writeOp: ({ op, version }) => writeOp({ op, tx, version })
});
