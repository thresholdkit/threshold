import { describe, expect, it } from "vite-plus/test";

import type { Authorized } from "../engine";
import type { ApplyCommand, EngineCommand } from "../engineCommand";

import { createIssuer } from "./createIssuer";

type Ref = { scopeId: string };
type ReadCommand = Extract<EngineCommand, { type: "catalog.read" }>;

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);
const SYMBOL_KEY = Symbol("symbolKey");
const REF = { scopeId: "scope" } satisfies Ref;
const OTHER_REF = { scopeId: "other" } satisfies Ref;

// A factory, because issuing freezes the call in place.
const applyCall = (): Authorized<ApplyCommand, Ref> => ({
  actor: "actor",
  command: {
    request: {
      dryRun: false,
      expectedHeadVersion: null,
      files: [
        {
          checksum: CHECKSUM,
          migration: "init",
          ops: [{ id: 1, op: { definition: "namespace", op: "create" }, path: "items/alpha" }]
        }
      ]
    },
    type: "catalog.apply"
  },
  requestId: "request",
  tenant: REF
});

const readCall = (): Authorized<ReadCommand, Ref> => ({
  actor: "actor",
  command: { type: "catalog.read", version: null },
  requestId: "request",
  tenant: REF
});

describe("createIssuer", () => {
  it("issue returns a deeply frozen call", () => {
    const issued = createIssuer<Ref>().issue(applyCall());

    expect(Object.isFrozen(issued)).toBe(true);
    expect(Object.isFrozen(issued.command)).toBe(true);
    expect(Object.isFrozen(issued.command.request.files)).toBe(true);
    expect(Object.isFrozen(issued.command.request.files[0].ops[0]?.op)).toBe(true);
    expect(Object.isFrozen(issued.tenant)).toBe(true);
  });

  it("freezes symbol-keyed and non-enumerable nested values", () => {
    const hiddenValue = { deep: {} };
    const symbolValue = { deep: {} };
    const tenant = { scopeId: "scope" };
    Object.defineProperty(tenant, "hidden", { enumerable: false, value: hiddenValue });
    Object.defineProperty(tenant, SYMBOL_KEY, { enumerable: true, value: symbolValue });

    createIssuer<Ref>().issue({ ...readCall(), tenant });

    expect(Object.isFrozen(hiddenValue)).toBe(true);
    expect(Object.isFrozen(hiddenValue.deep)).toBe(true);
    expect(Object.isFrozen(symbolValue)).toBe(true);
    expect(Object.isFrozen(tenant)).toBe(true);
  });

  it("refuses an accessor property and freezes nothing", () => {
    const command = {
      type: "catalog.read" as const,
      get version(): null {
        return null;
      }
    };

    expect(() => createIssuer<Ref>().issue({ ...readCall(), command })).toThrow(TypeError);
    expect(Object.isFrozen(command)).toBe(false);
  });

  it("refuses a cyclic input with TypeError and freezes nothing", () => {
    const cyclicTenant: { scopeId: string; self?: unknown } = { scopeId: "scope" };
    cyclicTenant.self = cyclicTenant;
    const command = { type: "catalog.read", version: null } as const satisfies ReadCommand;

    expect(() => createIssuer<Ref>().issue({ ...readCall(), command, tenant: cyclicTenant })).toThrow(TypeError);
    expect(Object.isFrozen(command)).toBe(false);
  });

  it("mutating an issued apply call throws TypeError", () => {
    const issued = createIssuer<Ref>().issue(applyCall());

    expect(() => {
      issued.command.request.expectedHeadVersion = 3;
    }).toThrow(TypeError);
    expect(() => {
      issued.command.request.files[0].ops.push({
        id: 2,
        op: { definition: "namespace", op: "create" },
        path: "items/beta"
      });
    }).toThrow(TypeError);
  });

  it("mutating an issued read call throws TypeError", () => {
    const issued = createIssuer<Ref>().issue(readCall());

    expect(() => {
      issued.command.version = 2;
    }).toThrow(TypeError);
  });

  it("isIssued is true only for the issued object", () => {
    const issuer = createIssuer<Ref>();
    const issued = issuer.issue(applyCall());

    expect(issuer.isIssued(issued)).toBe(true);
    expect(issuer.isIssued({ ...issued })).toBe(false);
    expect(issuer.isIssued(structuredClone(issued))).toBe(false);
    expect(issuer.isIssued(Object.freeze({ ...issued }))).toBe(false);
    expect(issuer.isIssued({ ...issued, tenant: OTHER_REF })).toBe(false);
  });

  it("a call issued by one issuer is not issued for another", () => {
    const issued = createIssuer<Ref>().issue(applyCall());

    expect(createIssuer<Ref>().isIssued(issued)).toBe(false);
  });
});
