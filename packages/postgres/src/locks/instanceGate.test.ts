import { Kysely, PostgresDialect } from "kysely";
import { describe, expect, it } from "vite-plus/test";

import { createRecordingPool } from "../testing/recordingPool.testUtils";
import { instanceGate } from "./instanceGate";

describe("instanceGate", () => {
  it("tryShared takes the shared instance gate", async () => {
    const answers = [true, false];
    const { pool, queries } = createRecordingPool({ respond: () => [{ acquired: answers.shift() }] });
    const tx = new Kysely<never>({ dialect: new PostgresDialect({ pool }) });

    await expect(instanceGate.tryShared({ tx })).resolves.toBe(true);
    await expect(instanceGate.tryShared({ tx })).resolves.toBe(false);

    expect(queries[0]).toStrictEqual({
      parameters: [1, 0],
      sql: 'select pg_try_advisory_xact_lock_shared($1, $2) as "acquired"'
    });
  });
});
