import { describe, expect, it } from "vite-plus/test";

import { createRecordingTransaction } from "../testing/recordingTransaction.testUtils";
import { hasVersion, readHead, readLedger } from "./catalogQueries";

const HEAD = 3;
const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);

describe("readHead", () => {
  it("selects the highest version", async () => {
    const { queries, tx } = await createRecordingTransaction({ respond: () => [{ head: HEAD }] });

    await expect(readHead(tx)).resolves.toBe(HEAD);
    expect(queries).toStrictEqual([
      { parameters: [], sql: 'select max("version") as "head" from "engine"."catalog_versions"' }
    ]);
  });

  it("is null for an empty catalog", async () => {
    const { tx } = await createRecordingTransaction({ respond: () => [{ head: null }] });

    await expect(readHead(tx)).resolves.toBeNull();
  });
});

describe("readLedger", () => {
  it("compiles to one select on catalog_versions with no join", async () => {
    const rows = [{ catalogVersion: 1, checksum: CHECKSUM, name: "001-first" }];
    const { queries, tx } = await createRecordingTransaction({ respond: () => rows });

    await expect(readLedger(tx)).resolves.toStrictEqual(rows);
    expect(queries).toStrictEqual([
      {
        parameters: [],
        sql: 'select "migration_name" as "name", "checksum", "version" as "catalogVersion" from "engine"."catalog_versions" order by "version"'
      }
    ]);
  });
});

describe("hasVersion", () => {
  it("looks the version up by value", async () => {
    const { queries, tx } = await createRecordingTransaction({ respond: () => [{ version: 2 }] });

    await expect(hasVersion({ tx, version: 2 })).resolves.toBe(true);
    expect(queries).toStrictEqual([
      { parameters: [2], sql: 'select "version" from "engine"."catalog_versions" where "version" = $1' }
    ]);
  });

  it("is false when no row matches", async () => {
    const { tx } = await createRecordingTransaction();

    await expect(hasVersion({ tx, version: 9 })).resolves.toBe(false);
  });
});
