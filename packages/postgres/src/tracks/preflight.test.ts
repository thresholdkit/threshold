import { assert, describe, expect, it } from "vite-plus/test";

import { componentTenancies } from "./componentDescriptor";
import { classifyLedgers, type KnownTrack } from "./preflight";

const INIT = "1796855800165_init";
const NEXT = "1796855801758_next";
const LATER = "1796855802000_later";

const engine = (migrations: ReadonlyArray<string> = [INIT]): KnownTrack => ({
  migrations,
  name: "engine",
  tenancy: componentTenancies.scoped
});
const gateway = (migrations: ReadonlyArray<string> = [INIT]): KnownTrack => ({
  migrations,
  name: "gateway",
  tenancy: componentTenancies.instance
});
const tenancyAlpha = (migrations: ReadonlyArray<string> = [INIT]): KnownTrack => ({
  migrations,
  name: "tenancy_alpha",
  tenancy: componentTenancies.instance
});

const ledgersOf = (entries: Record<string, ReadonlyArray<string>>) => new Map(Object.entries(entries));

describe("classifyLedgers", () => {
  it("an empty database is code ahead", () => {
    const result = classifyLedgers({ known: [engine(), gateway()], ledgers: ledgersOf({}), policyTrack: null });

    expect(result).toStrictEqual({
      ok: true,
      state: "codeAhead",
      tracks: [
        { known: true, state: "codeAhead", track: "engine" },
        { known: true, state: "codeAhead", track: "gateway" }
      ]
    });
  });

  it("matching ledgers are current", () => {
    const result = classifyLedgers({
      known: [engine([INIT, NEXT]), gateway()],
      ledgers: ledgersOf({ engine: [INIT, NEXT], gateway: [INIT] }),
      policyTrack: null
    });

    expect(result).toMatchObject({ ok: true, state: "current" });
  });

  it("a ledger behind the code is code ahead", () => {
    const result = classifyLedgers({
      known: [engine([INIT, NEXT])],
      ledgers: ledgersOf({ engine: [INIT] }),
      policyTrack: null
    });

    expect(result).toMatchObject({ ok: true, state: "codeAhead", tracks: [{ state: "codeAhead" }] });
  });

  it("a ledger with a migration the code lacks is database ahead", () => {
    const result = classifyLedgers({
      known: [engine([INIT])],
      ledgers: ledgersOf({ engine: [INIT, NEXT] }),
      policyTrack: null
    });

    expect(result).toMatchObject({ ok: true, state: "databaseAhead", tracks: [{ state: "databaseAhead" }] });
  });

  it("an unknown track counts as database ahead", () => {
    const result = classifyLedgers({
      known: [engine(), gateway()],
      ledgers: ledgersOf({ engine: [INIT], gateway: [INIT], reports: [INIT] }),
      policyTrack: null
    });

    expect(result).toMatchObject({ ok: true, state: "databaseAhead" });
    assert(result.ok);
    expect(result.tracks).toContainEqual({ known: false, state: "databaseAhead", track: "reports" });
  });

  it("an unknown track beside pending migrations is refused", () => {
    const result = classifyLedgers({
      known: [engine([INIT, NEXT])],
      ledgers: ledgersOf({ engine: [INIT], reports: [INIT] }),
      policyTrack: null
    });

    expect(result).toStrictEqual({ code: "ledger_mixed", ok: false, tracks: ["engine", "reports"] });
  });

  it("a ledger that differs from the code at the same position is refused", () => {
    const result = classifyLedgers({
      known: [engine([INIT, NEXT])],
      ledgers: ledgersOf({ engine: [INIT, LATER] }),
      policyTrack: null
    });

    expect(result).toStrictEqual({ code: "ledger_diverged", ok: false, tracks: ["engine"] });
  });

  it("code ahead on one track and database ahead on another is refused", () => {
    const result = classifyLedgers({
      known: [engine([INIT, NEXT]), gateway([INIT])],
      ledgers: ledgersOf({ engine: [INIT], gateway: [INIT, NEXT] }),
      policyTrack: null
    });

    expect(result).toStrictEqual({ code: "ledger_mixed", ok: false, tracks: ["engine", "gateway"] });
  });

  it.each<[string, ReadonlyArray<string>]>([
    ["filled", [INIT]],
    ["empty", []]
  ])("a null policy track refuses a policy ledger that is %s", (_case, ledger) => {
    const result = classifyLedgers({
      known: [engine()],
      ledgers: ledgersOf({ engine: [INIT], tenancy_alpha: ledger }),
      policyTrack: null
    });

    expect(result).toStrictEqual({ code: "storage_policy_mismatch", ok: false, tracks: ["tenancy_alpha"] });
  });

  it("a foreign policy ledger is refused", () => {
    const result = classifyLedgers({
      known: [engine(), tenancyAlpha()],
      ledgers: ledgersOf({ engine: [INIT], tenancy_alpha: [INIT], tenancy_beta: [INIT] }),
      policyTrack: "tenancy_alpha"
    });

    expect(result).toStrictEqual({ code: "storage_policy_mismatch", ok: false, tracks: ["tenancy_beta"] });
  });

  it("a scoped ledger without the policy's own ledger is refused", () => {
    const result = classifyLedgers({
      known: [engine(), tenancyAlpha()],
      ledgers: ledgersOf({ engine: [INIT] }),
      policyTrack: "tenancy_alpha"
    });

    expect(result).toStrictEqual({ code: "storage_policy_mismatch", ok: false, tracks: ["engine"] });
  });

  it("an empty own policy ledger counts as present", () => {
    const result = classifyLedgers({
      known: [engine(), tenancyAlpha()],
      ledgers: ledgersOf({ engine: [INIT], tenancy_alpha: [] }),
      policyTrack: "tenancy_alpha"
    });

    expect(result).toMatchObject({ ok: true, state: "codeAhead" });
    assert(result.ok);
    expect(result.tracks).toContainEqual({ known: true, state: "codeAhead", track: "tenancy_alpha" });
  });

  it("a policy on an empty database is code ahead", () => {
    const result = classifyLedgers({
      known: [tenancyAlpha(), engine()],
      ledgers: ledgersOf({}),
      policyTrack: "tenancy_alpha"
    });

    expect(result).toMatchObject({ ok: true, state: "codeAhead" });
  });

  it("the fingerprint wins over divergence", () => {
    const result = classifyLedgers({
      known: [engine([INIT, NEXT])],
      ledgers: ledgersOf({ engine: [INIT, LATER], tenancy_alpha: [INIT] }),
      policyTrack: null
    });

    expect(result).toMatchObject({ code: "storage_policy_mismatch", ok: false });
  });

  it("names sort by UTF-16 code unit", () => {
    const result = classifyLedgers({
      known: [engine(["a_x", "B_x"])],
      ledgers: ledgersOf({ engine: ["B_x"] }),
      policyTrack: null
    });

    expect(result).toMatchObject({ ok: true, state: "codeAhead" });
  });
});
