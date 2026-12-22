import { catalogResponseSchema } from "@thresholdkit/migration-protocol";
import { describe, expect, it } from "vite-plus/test";

import { createRecordingTransaction } from "../testing/recordingTransaction.testUtils";
import { emptyCatalogRead } from "./emptyCatalogRead";

const read = ({ respond, version }: { respond: () => readonly object[]; version: number | null }) =>
  createRecordingTransaction({ respond }).then(({ tx }) =>
    emptyCatalogRead({ actor: "actor", command: { type: "catalog.read", version }, requestId: "request", tx })
  );

describe("emptyCatalogRead", () => {
  it("returns the head with an empty model", async () => {
    const result = await read({ respond: () => [{ head: 2 }], version: null });

    expect(result).toStrictEqual({
      catalog: { grants: {}, limits: {}, namespaces: {}, plans: {}, version: 2 },
      ok: true
    });
    expect(result.ok ? catalogResponseSchema.safeParse(result.catalog).success : false).toBe(true);
  });

  it("returns version null for an empty catalog", async () => {
    const result = await read({ respond: () => [{ head: null }], version: null });

    expect(result).toMatchObject({ catalog: { version: null }, ok: true });
  });

  it("returns a requested version that exists", async () => {
    const result = await read({ respond: () => [{ version: 1 }], version: 1 });

    expect(result).toMatchObject({ catalog: { version: 1 }, ok: true });
  });

  it("answers versionNotFound for an unknown version", async () => {
    const result = await read({ respond: () => [], version: 7 });

    expect(result).toStrictEqual({ code: "versionNotFound", message: "The catalog version was not found", ok: false });
  });
});
