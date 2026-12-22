import { expect, it } from "vite-plus/test";

import { createTestDb } from "../testing/testDb.testUtils";
import { instanceOnly } from "./instanceOnly";

const { db } = createTestDb();

it("resolves to the instance with a null tenant", async () => {
  expect(await instanceOnly.resolve({ db, scope: { kind: "instance" } })).toStrictEqual({
    ok: true,
    resolution: { chain: [{ kind: "instance" }], target: { kind: "tenant", tenant: null } }
  });
});
