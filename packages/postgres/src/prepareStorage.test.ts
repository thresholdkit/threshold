import type { MigrationProvider } from "kysely/migration";

import { Kysely, PostgresDialect } from "kysely";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { type ComponentDescriptor, componentTenancies } from "./componentDescriptor";
import { migrateTracks } from "./migrateTracks";
import { noTenancy } from "./noTenancy";
import { preflight } from "./preflight";
import { checkTenancyComposition, prepareStorage } from "./prepareStorage";
import { createRecordingPool } from "./recordingPool.testUtils";
import { type ReconcileResult, type TenancyPolicy, reconcileModes } from "./tenancyPolicy";

vi.mock("./preflight", async (importOriginal) => ({ ...(await importOriginal<object>()), preflight: vi.fn() }));
vi.mock("./migrateTracks", () => ({ migrateTracks: vi.fn() }));

const events: string[] = [];

const { pool } = createRecordingPool();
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

const createFakePolicy = ({
  reconcile = async () => ({ ok: true }),
  track = policyTrack
}: {
  reconcile?: () => Promise<ReconcileResult>;
  track?: ComponentDescriptor;
} = {}) => {
  const wrapped: MigrationProvider[] = [];
  const reconcileCalls: unknown[] = [];
  const policy: TenancyPolicy<null> = {
    ...noTenancy,
    name: "fake",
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

  return { policy, reconcileCalls, wrapped };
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
    const { policy, wrapped } = createFakePolicy();

    await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, policy });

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
    const { policy } = createFakePolicy();

    await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, policy });

    expect(vi.mocked(migrateTracks).mock.calls[0]?.[0].tracks.map(({ name }) => name)).toStrictEqual([
      "tenancy_alpha",
      "engine",
      "gateway"
    ]);
    expect(vi.mocked(preflight)).toHaveBeenCalledWith(expect.objectContaining({ policyTrack: "tenancy_alpha" }));
  });

  it("reconciles after the tracks with the given mode when code is ahead", async () => {
    const { policy, reconcileCalls } = createFakePolicy();

    const result = await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, policy });

    expect(events).toStrictEqual(["migrateTracks", "reconcile:apply"]);
    expect(reconcileCalls[0]).toMatchObject({ mode: "apply", schemas: ["engine"] });
    expect((reconcileCalls[0] as { db: unknown }).db).toBe(db);
    expect(result).toMatchObject({ ok: true, state: "codeAhead" });
  });

  it("reconciles on a current database without migrating", async () => {
    preflightReturns("current");
    const { policy } = createFakePolicy();

    await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.check, policy });

    expect(events).toStrictEqual(["reconcile:check"]);
  });

  it("skips tracks and reconcile when the database is ahead", async () => {
    preflightReturns("databaseAhead");
    const { policy } = createFakePolicy();

    const result = await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, policy });

    expect(result).toMatchObject({ ok: true, state: "databaseAhead" });
    expect(events).toStrictEqual([]);
  });

  it("a reconcile failure code refuses boot verbatim", async () => {
    const { policy } = createFakePolicy({ reconcile: async () => ({ code: "fixture_not_enforced", ok: false }) });

    const result = await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, policy });

    expect(result).toMatchObject({ code: "fixture_not_enforced", ok: false });
  });

  it("check mode refuses pending migrations", async () => {
    const { policy } = createFakePolicy();

    const result = await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.check, policy });

    expect(result).toStrictEqual({ code: "migrations_pending", ok: false, tracks: ["engine"] });
    expect(events).toStrictEqual([]);
  });

  it("a preflight refusal passes through", async () => {
    vi.mocked(preflight).mockResolvedValue({ code: "storage_policy_mismatch", ok: false, tracks: ["engine"] });
    const { policy } = createFakePolicy();

    const result = await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, policy });

    expect(result).toStrictEqual({ code: "storage_policy_mismatch", ok: false, tracks: ["engine"] });
    expect(events).toStrictEqual([]);
  });

  it("a failed track stops before reconcile", async () => {
    const cause = new Error("boom");
    vi.mocked(migrateTracks).mockResolvedValue({ cause, code: "track_migration_failed", ok: false, track: "engine" });
    const { policy } = createFakePolicy();

    const result = await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, policy });

    expect(result).toStrictEqual({ cause, code: "track_migration_failed", ok: false, tracks: ["engine"] });
    expect(events).toStrictEqual([]);
  });

  it("noTenancy runs without a policy track or reconcile", async () => {
    await prepareStorage({ components: [engine, gateway], db, mode: reconcileModes.apply, policy: noTenancy });

    expect(vi.mocked(preflight)).toHaveBeenCalledWith(expect.objectContaining({ policyTrack: null }));
    expect(vi.mocked(migrateTracks).mock.calls[0]?.[0].tracks.map(({ name }) => name)).toStrictEqual([
      "engine",
      "gateway"
    ]);
  });

  it("refuses a policy without a track when it is not noTenancy", async () => {
    const { policy } = createFakePolicy();
    const { track: _track, ...withoutTrack } = policy;

    const result = await prepareStorage({
      components: [engine],
      db,
      mode: reconcileModes.apply,
      policy: withoutTrack
    });

    expect(result).toStrictEqual({ code: "policy_track_required", ok: false, tracks: [] });
    expect(vi.mocked(preflight)).not.toHaveBeenCalled();
  });

  it("refuses an unprefixed policy track", async () => {
    const { policy } = createFakePolicy({
      track: describeTrack({ name: "alpha", tenancy: componentTenancies.instance })
    });

    const result = await prepareStorage({ components: [engine], db, mode: reconcileModes.apply, policy });

    expect(result).toStrictEqual({ code: "policy_track_name_invalid", ok: false, tracks: ["alpha"] });
  });

  it("refuses a prefixed component under noTenancy", async () => {
    const extra = describeTrack({ name: "tenancy_extra", tenancy: componentTenancies.instance });

    const result = await prepareStorage({
      components: [engine, extra],
      db,
      mode: reconcileModes.apply,
      policy: noTenancy
    });

    expect(result).toStrictEqual({ code: "policy_track_name_invalid", ok: false, tracks: ["tenancy_extra"] });
    expect(vi.mocked(preflight)).not.toHaveBeenCalled();
  });

  it("refuses a component that carries the policy prefix", async () => {
    const { policy } = createFakePolicy();
    const extra = describeTrack({ name: "tenancy_extra", tenancy: componentTenancies.instance });

    const result = await prepareStorage({ components: [engine, extra], db, mode: reconcileModes.apply, policy });

    expect(result).toStrictEqual({ code: "policy_track_name_invalid", ok: false, tracks: ["tenancy_extra"] });
  });
});

describe("checkTenancyComposition", () => {
  it("accepts noTenancy and a well-formed policy", () => {
    expect(checkTenancyComposition({ components: [engine], policy: noTenancy })).toStrictEqual({ ok: true });
    expect(checkTenancyComposition({ components: [engine], policy: createFakePolicy().policy })).toStrictEqual({
      ok: true
    });
  });
});
