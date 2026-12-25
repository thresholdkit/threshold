import type { MigrationProvider } from "kysely/migration";

import { ENGINE_SCHEMA } from "@thresholdkit/engine";
import { Kysely, PostgresDialect } from "kysely";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { type ReconcileResult, type TrackScoping, reconcileModes } from "../tenants/storageHooks";
import { createIdlePool } from "../testing/idlePool.testUtils";
import { type ComponentDescriptor, componentTenancies } from "./componentDescriptor";
import { migrateTracks } from "./migrateTracks";
import { preflight } from "./preflight";
import { checkTrackNames, prepareStorage } from "./prepareStorage";

vi.mock("./preflight", async (importOriginal) => ({ ...(await importOriginal<object>()), preflight: vi.fn() }));
vi.mock("./migrateTracks", () => ({ migrateTracks: vi.fn() }));

const events: string[] = [];

const pool = createIdlePool();
const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });

const describeTrack = ({ name, tenancy }: Pick<ComponentDescriptor, "name" | "tenancy">): ComponentDescriptor => ({
  name,
  provider: { getMigrations: async () => ({}) },
  schema: name,
  tenancy
});

const engine = describeTrack({ name: "engine", tenancy: componentTenancies.scoped });
const gateway = describeTrack({ name: "gateway", tenancy: componentTenancies.instance });
const policyTrack = describeTrack({ name: "tenancy_alpha", tenancy: componentTenancies.instance });
const wrappedEngineProvider: MigrationProvider = { getMigrations: async () => ({}) };

const reports = [{ known: true, state: "codeAhead", track: "engine" }] as const;

const createFakeScoping = ({
  reconcile = async () => ({ ok: true }),
  track = policyTrack
}: {
  reconcile?: () => Promise<ReconcileResult>;
  track?: ComponentDescriptor;
} = {}) => {
  const wrapped: MigrationProvider[] = [];
  const reconcileCalls: unknown[] = [];
  const scoping: TrackScoping = {
    reconcile: async (input) => {
      reconcileCalls.push(input);
      events.push(`reconcile:${input.mode}`);

      return reconcile();
    },
    track,
    wrapMigrations: (provider) => {
      wrapped.push(provider);

      return wrappedEngineProvider;
    }
  };

  return { reconcileCalls, scoping, wrapped };
};

const preflightReturns = (state: "codeAhead" | "current" | "databaseAhead") =>
  vi.mocked(preflight).mockResolvedValue({ ok: true, state, tracks: reports });

describe("prepareStorage", () => {
  beforeEach(() => {
    events.length = 0;
    vi.mocked(preflight).mockReset();
    vi.mocked(migrateTracks).mockReset();
    vi.mocked(migrateTracks).mockImplementation(async () => {
      events.push("migrateTracks");

      return { ok: true };
    });
    preflightReturns("codeAhead");
  });

  it("wraps only scoped tracks", async () => {
    const { scoping, wrapped } = createFakeScoping();

    await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, scoping });

    const [{ tracks }] = vi.mocked(migrateTracks).mock.calls[0] ?? [{ tracks: [] }];

    expect(wrapped).toStrictEqual([engine.provider]);
    expect(wrapped[0]).toBe(engine.provider);
    expect(tracks.map(({ provider }) => provider)).toStrictEqual([
      policyTrack.provider,
      wrappedEngineProvider,
      gateway.provider
    ]);
    expect(tracks[0]?.provider).toBe(policyTrack.provider);
    expect(tracks[2]?.provider).toBe(gateway.provider);
  });

  it("runs the policy track first", async () => {
    const { scoping } = createFakeScoping();

    await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, scoping });

    expect(vi.mocked(migrateTracks).mock.calls[0]?.[0].tracks.map(({ name }) => name)).toStrictEqual([
      "tenancy_alpha",
      "engine",
      "gateway"
    ]);
    expect(vi.mocked(preflight)).toHaveBeenCalledWith(expect.objectContaining({ policyTrack: "tenancy_alpha" }));
  });

  it("reconciles after the tracks with the given mode when code is ahead", async () => {
    const { reconcileCalls, scoping } = createFakeScoping();

    const result = await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, scoping });

    expect(events).toStrictEqual(["migrateTracks", "reconcile:apply"]);
    expect(reconcileCalls[0]).toMatchObject({ mode: "apply", schemas: [ENGINE_SCHEMA] });
    expect((reconcileCalls[0] as { db: unknown }).db).toBe(db);
    expect(result).toMatchObject({ ok: true, state: "codeAhead" });
  });

  it("reconciles on a current database without migrating", async () => {
    preflightReturns("current");
    const { scoping } = createFakeScoping();

    await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.check, scoping });

    expect(events).toStrictEqual(["reconcile:check"]);
  });

  it("skips tracks and reconcile when the database is ahead", async () => {
    preflightReturns("databaseAhead");
    const { scoping } = createFakeScoping();

    const result = await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, scoping });

    expect(result).toMatchObject({ ok: true, state: "databaseAhead" });
    expect(events).toStrictEqual([]);
  });

  it("a reconcile failure code refuses boot verbatim", async () => {
    const { scoping } = createFakeScoping({ reconcile: async () => ({ code: "fixture_not_enforced", ok: false }) });

    const result = await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, scoping });

    expect(result).toMatchObject({ code: "fixture_not_enforced", ok: false });
  });

  it("check mode refuses pending migrations", async () => {
    const { scoping } = createFakeScoping();

    const result = await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.check, scoping });

    expect(result).toStrictEqual({ code: "migrations_pending", ok: false, tracks: ["engine"] });
    expect(events).toStrictEqual([]);
  });

  it("a preflight refusal passes through", async () => {
    vi.mocked(preflight).mockResolvedValue({ code: "storage_policy_mismatch", ok: false, tracks: ["engine"] });
    const { scoping } = createFakeScoping();

    const result = await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, scoping });

    expect(result).toStrictEqual({ code: "storage_policy_mismatch", ok: false, tracks: ["engine"] });
    expect(events).toStrictEqual([]);
  });

  it("a failed track stops before reconcile", async () => {
    const cause = new Error("boom");
    vi.mocked(migrateTracks).mockResolvedValue({ cause, code: "track_migration_failed", ok: false, track: "engine" });
    const { scoping } = createFakeScoping();

    const result = await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, scoping });

    expect(result).toStrictEqual({ cause, code: "track_migration_failed", ok: false, tracks: ["engine"] });
    expect(events).toStrictEqual([]);
  });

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
    vi.mocked(migrateTracks).mockImplementation(async () => {
      vi.mocked(preflight).mockImplementationOnce(secondLook);

      return { cause, code: "track_migration_failed", ok: false, track: "engine" };
    });

    const result = await prepareStorage({ components: [engine], db, mode: reconcileModes.apply, scoping: null });

    expect(result).toStrictEqual({ cause, code: "track_migration_failed", ok: false, tracks: ["engine"] });
  });

  it("null scoping runs without a policy track or reconcile", async () => {
    await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, scoping: null });

    expect(vi.mocked(preflight)).toHaveBeenCalledWith(expect.objectContaining({ policyTrack: null }));
    expect(vi.mocked(migrateTracks).mock.calls[0]?.[0].tracks.map(({ name }) => name)).toStrictEqual([
      "engine",
      "gateway"
    ]);
  });

  it("does not compile without a policy track", () => {
    const { scoping } = createFakeScoping();
    const { track: _track, ...withoutTrack } = scoping;

    // @ts-expect-error scoping needs its policy track
    const check = () => checkTrackNames({ components: [engine], scoping: withoutTrack });

    expect(check).toBeTypeOf("function");
  });

  it("refuses an unprefixed policy track", async () => {
    const { scoping } = createFakeScoping({
      track: describeTrack({ name: "alpha", tenancy: componentTenancies.instance })
    });

    const result = await prepareStorage({ components: [engine], db, mode: reconcileModes.apply, scoping });

    expect(result).toStrictEqual({ code: "policy_track_name_invalid", ok: false, tracks: ["alpha"] });
  });

  it("refuses a prefixed component under null scoping", async () => {
    const extra = describeTrack({ name: "tenancy_extra", tenancy: componentTenancies.instance });

    const result = await prepareStorage({
      components: [engine, extra],
      db,
      mode: reconcileModes.apply,
      scoping: null
    });

    expect(result).toStrictEqual({ code: "policy_track_name_invalid", ok: false, tracks: ["tenancy_extra"] });
    expect(vi.mocked(preflight)).not.toHaveBeenCalled();
  });

  it("refuses a component that carries the policy prefix", async () => {
    const { scoping } = createFakeScoping();
    const extra = describeTrack({ name: "tenancy_extra", tenancy: componentTenancies.instance });

    const result = await prepareStorage({ components: [engine, extra], db, mode: reconcileModes.apply, scoping });

    expect(result).toStrictEqual({ code: "policy_track_name_invalid", ok: false, tracks: ["tenancy_extra"] });
  });
});

describe("checkTrackNames", () => {
  it("accepts null scoping and a well-formed scoping", () => {
    expect(checkTrackNames({ components: [engine], scoping: null })).toStrictEqual({ ok: true });
    expect(checkTrackNames({ components: [engine], scoping: createFakeScoping().scoping })).toStrictEqual({
      ok: true
    });
  });
});
