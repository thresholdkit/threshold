import { describe, expect, it, vi } from "vite-plus/test";

import type { InstanceGate } from "../runtime/storagePort";

import { createRecordingTransaction } from "../testing/recordingTransaction.testUtils";
import { createKyselyApplyStore } from "./kyselyApplyStore";

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);

const setUp = async ({ respond }: { respond?: (sql: string) => readonly object[] } = {}) => {
  const recording = await createRecordingTransaction({ respond });
  const instanceGate = { tryShared: vi.fn<InstanceGate["tryShared"]>(async () => true) };

  return { ...recording, instanceGate, store: createKyselyApplyStore({ instanceGate, tx: recording.tx }) };
};

describe("createKyselyApplyStore", () => {
  it("inserts the one ledger row", async () => {
    const { queries, store } = await setUp();

    await store.openVersion({ checksum: CHECKSUM, migrationName: "001-first", version: 1 });

    expect(queries).toStrictEqual([
      {
        parameters: [CHECKSUM, "001-first", 1],
        sql: 'insert into "engine"."catalog_versions" ("checksum", "migration_name", "version") values ($1, $2, $3)'
      }
    ]);
  });

  it("reads the ledger from catalog_versions alone, in version order", async () => {
    const rows = [{ catalogVersion: 1, checksum: CHECKSUM, name: "001-first" }];
    const { queries, store } = await setUp({ respond: () => rows });

    await expect(store.readLedger()).resolves.toStrictEqual(rows);
    expect(queries).toStrictEqual([
      {
        parameters: [],
        sql: 'select "migration_name" as "name", "checksum", "version" as "catalogVersion" from "engine"."catalog_versions" order by "version"'
      }
    ]);
  });

  it("takes the instance gate through the gate and the catalog lock through the transaction", async () => {
    const { instanceGate, store, tx } = await setUp();

    await expect(store.tryInstanceGate()).resolves.toBe(true);
    await expect(store.tryCatalogLock()).resolves.toBe(true);
    expect(instanceGate.tryShared).toHaveBeenCalledExactlyOnceWith({ tx });
  });
});
