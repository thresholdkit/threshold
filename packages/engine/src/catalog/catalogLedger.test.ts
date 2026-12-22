import { ledgerResponseSchema } from "@thresholdkit/migration-protocol";
import { describe, expect, it } from "vite-plus/test";

import { createRecordingTransaction } from "../testing/recordingTransaction.testUtils";
import { catalogLedger } from "./catalogLedger";

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);

describe("catalogLedger", () => {
  it("maps rows in version order to the ledger response", async () => {
    const rows = [
      { catalogVersion: 1, checksum: CHECKSUM, name: "001-first" },
      { catalogVersion: 2, checksum: CHECKSUM, name: "002-second" }
    ];
    const { tx } = await createRecordingTransaction({ respond: () => rows });

    const result = await catalogLedger({
      actor: "actor",
      command: { type: "catalog.ledger" },
      requestId: "request",
      tx
    });

    expect(result).toStrictEqual({ ledger: rows, ok: true });
    expect(ledgerResponseSchema.parse(result.ledger)).toStrictEqual(rows);
  });
});
