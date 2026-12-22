import { constraintModes } from "@thresholdkit/engine";
import { Kysely, PostgresDialect } from "kysely";
import { describe, expect, it } from "vite-plus/test";

import { createRecordingPool } from "../../testing/recordingPool.testUtils";
import { setConstraints } from "./setConstraints";

describe("setConstraints", () => {
  it("compiles both modes to set constraints all", async () => {
    const { pool, queries } = createRecordingPool();
    const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

    await setConstraints({ mode: constraintModes.deferred, tx: db });
    await setConstraints({ mode: constraintModes.immediate, tx: db });

    expect(queries.map(({ parameters, sql }) => ({ parameters, sql }))).toStrictEqual([
      { parameters: [], sql: "set constraints all deferred" },
      { parameters: [], sql: "set constraints all immediate" }
    ]);
  });
});
