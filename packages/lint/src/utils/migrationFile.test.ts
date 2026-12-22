import { describe, expect, it } from "vite-plus/test";

import { isMigrationFile } from "./migrationFile";

describe("isMigrationFile", () => {
  it("matches migrations under src/database/migrations", () => {
    expect(isMigrationFile("packages/engine/src/database/migrations/1_a-b.ts")).toBe(true);
  });

  it("keeps matching migrations under the former src/migrations", () => {
    expect(isMigrationFile("packages/gateway/src/migrations/1_a-b.ts")).toBe(true);
  });

  it("ignores files outside a migrations folder", () => {
    expect(isMigrationFile("packages/gateway/src/database/gatewayTables.ts")).toBe(false);
  });
});
