import { composition } from "@thresholdkit/community";
import { engineTrack } from "@thresholdkit/engine";
import { prepareStorage, reconcileModes, storageRefusals } from "@thresholdkit/postgres";
import { itWithDatabase } from "@thresholdkit/postgres-testkit/vitest";
import { describe, expect } from "vite-plus/test";

const { tenancy, tracks } = composition;

// Needs a real database: the ledger tables and the check-mode refusal are read from and written to Postgres catalogs and
// tables, which mocks cannot show. The gateway's own constraints and seeded rows are tested in that package.
describe("the backend tracks against PostgreSQL", () => {
  itWithDatabase("records both tracks and restarts in check mode", async ({ database: { db } }) => {
    const applied = await prepareStorage({
      components: tracks,
      db,
      mode: reconcileModes.apply,
      scoping: tenancy.scoping
    });

    expect(applied.ok).toBe(true);

    const restarted = await prepareStorage({
      components: tracks,
      db,
      mode: reconcileModes.check,
      scoping: tenancy.scoping
    });

    expect(restarted).toMatchObject({
      ok: true,
      state: "current",
      tracks: [
        { known: true, state: "current", track: "engine" },
        { known: true, state: "current", track: "gateway" }
      ]
    });
  });

  itWithDatabase(
    "refuses check mode on a database that only the engine track prepared",
    async ({ database: { db } }) => {
      const engineOnly = await prepareStorage({
        components: [engineTrack],
        db,
        mode: reconcileModes.apply,
        scoping: tenancy.scoping
      });

      expect(engineOnly.ok).toBe(true);

      const checked = await prepareStorage({
        components: tracks,
        db,
        mode: reconcileModes.check,
        scoping: tenancy.scoping
      });

      expect(checked).toMatchObject({ code: storageRefusals.migrationsPending, ok: false, tracks: ["gateway"] });
    }
  );
});
