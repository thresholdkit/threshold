import type { Nullable } from "@thresholdkit/utilities";

import { Kysely, PostgresDialect } from "kysely";
import { describe, expect, it, vi } from "vite-plus/test";

import { defineTrackScoping } from "../tenants/defineTrackScoping";
import { type TrackScoping, reconcileModes } from "../tenants/storageHooks";
import { createIdlePool } from "../testing/idlePool.testUtils";
import { type ComponentDescriptor, componentTenancies, defineComponentDescriptor } from "./componentDescriptor";
import { migrateTracks } from "./migrateTracks";
import { preflight } from "./preflight";
import { checkTrackNames, prepareStorage } from "./prepareStorage";

vi.mock("./preflight", async (importOriginal) => ({ ...(await importOriginal<object>()), preflight: vi.fn() }));
vi.mock("./migrateTracks", () => ({ migrateTracks: vi.fn() }));

const pool = createIdlePool();
const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

const describeTrack = ({ name, tenancy }: Pick<ComponentDescriptor, "name" | "tenancy">) =>
  defineComponentDescriptor({
    name,
    provider: { getMigrations: async () => ({}) },
    schema: name,
    tenancy
  });

const engine = describeTrack({ name: "engine", tenancy: componentTenancies.scoped });
const extra = describeTrack({ name: "tenancy_extra", tenancy: componentTenancies.instance });

const scopingBy = (name: string) =>
  defineTrackScoping({
    track: describeTrack({ name, tenancy: componentTenancies.instance }),
    wrapMigrations: (provider) => provider
  });

const reports = [{ known: true, state: "codeAhead", track: "engine" }] as const;

describe("prepareStorage", () => {
  it.each<[string, () => ReturnType<typeof preflight>]>([
    ["refuses the database", async () => ({ code: "ledger_mixed", ok: false, tracks: ["engine"] })],
    [
      "fails itself",
      async () => {
        throw new Error("connection lost");
      }
    ]
  ])("reports the failed migration when the second look at the ledgers %s", async (_case, secondLook) => {
    const cause = new Error("boom");
    vi.mocked(preflight)
      .mockResolvedValueOnce({ ok: true, state: "codeAhead", tracks: reports })
      .mockImplementationOnce(secondLook);
    vi.mocked(migrateTracks).mockResolvedValue({ cause, code: "track_migration_failed", ok: false, track: "engine" });

    const result = await prepareStorage({ components: [engine], db, mode: reconcileModes.apply, scoping: null });

    expect(result).toStrictEqual({ cause, code: "track_migration_failed", ok: false, tracks: ["engine"] });
  });
});

describe("checkTrackNames", () => {
  it("accepts null scoping and a well-formed scoping", () => {
    expect(checkTrackNames({ components: [engine], scoping: null })).toStrictEqual({ ok: true });
    expect(checkTrackNames({ components: [engine], scoping: scopingBy("tenancy_alpha") })).toStrictEqual({ ok: true });
  });

  it.each<{ components: ComponentDescriptor[]; misnamed: string; scoping: Nullable<TrackScoping>; wrong: string }>([
    {
      components: [engine],
      misnamed: "alpha",
      scoping: scopingBy("alpha"),
      wrong: "a policy track without the reserved prefix"
    },
    {
      components: [engine, extra],
      misnamed: "tenancy_extra",
      scoping: null,
      wrong: "a component with the prefix, without scoping"
    },
    {
      components: [engine, extra],
      misnamed: "tenancy_extra",
      scoping: scopingBy("tenancy_alpha"),
      wrong: "a component with the prefix, beside a policy track"
    }
  ])("refuses $wrong", ({ components, misnamed, scoping }) => {
    expect(checkTrackNames({ components, scoping })).toStrictEqual({
      code: "policy_track_name_invalid",
      ok: false,
      tracks: [misnamed]
    });
  });
});
