import { describe, expect, it } from "vite-plus/test";

import type { Authorized } from "../engine";

import { type ApplyCommand, type ReadCommand, catalogActions, catalogCommand } from "../engineCommand";
import { createIssuer } from "./createIssuer";

type TestTenantRef = { scopeId: string };

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);
const SYMBOL_KEY = Symbol("symbolKey");
const REF = { scopeId: "scope" } satisfies TestTenantRef;
const OTHER_REF = { scopeId: "other" } satisfies TestTenantRef;

const applyCall = (): Authorized<ApplyCommand, TestTenantRef> => ({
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
    type: catalogCommand(catalogActions.apply)
  },
  requestId: "request",
  tenant: REF
});

const readCall = (): Authorized<ReadCommand, TestTenantRef> => ({
  actor: "actor",
  command: { type: catalogCommand(catalogActions.read), version: null },
  requestId: "request",
  tenant: REF
});

describe("createIssuer", () => {
  it("issue returns a deeply frozen call", () => {
    const issued = createIssuer<TestTenantRef>().issue(applyCall());

    expect(Object.isFrozen(issued)).toBe(true);
    expect(Object.isFrozen(issued.command)).toBe(true);
    expect(Object.isFrozen(issued.command.request.files)).toBe(true);
    expect(Object.isFrozen(issued.command.request.files[0].ops[0]?.op)).toBe(true);
    expect(Object.isFrozen(issued.tenant)).toBe(true);
  });

  it("returns a snapshot, not the caller's object, and later caller mutation does not reach it", () => {
    const caller = readCall();
    const issued = createIssuer<TestTenantRef>().issue(caller);

    expect(issued).not.toBe(caller);
    expect(issued.command).not.toBe(caller.command);
    expect(Object.isFrozen(caller)).toBe(false);

    caller.command.version = 2;
    caller.tenant.scopeId = "changed";

    expect(issued.command.version).toBeNull();
    expect(issued.tenant.scopeId).toBe("scope");
  });

  it("refuses an object that inherits its command through a getter on the prototype", () => {
    const secret = { type: "catalog.read", version: 1 };
    const inherited = {
      get command() {
        return secret;
      }
    };
    const caller = Object.assign(Object.create(inherited), { actor: "actor", requestId: "request", tenant: REF });

    expect(() => createIssuer<TestTenantRef>().issue(caller)).toThrow(TypeError);
    expect(Object.isFrozen(secret)).toBe(false);
  });

  it("refuses a Proxy input with TypeError", () => {
    const proxy = new Proxy(readCall(), {});

    expect(() => createIssuer<TestTenantRef>().issue(proxy)).toThrow(TypeError);
  });

  it("refuses an own accessor property and freezes nothing", () => {
    const command = {
      type: catalogCommand(catalogActions.read),
      get version(): null {
        return null;
      }
    };

    expect(() => createIssuer<TestTenantRef>().issue({ ...readCall(), command })).toThrow(TypeError);
    expect(Object.isFrozen(command)).toBe(false);
  });

  it("refuses a nested object whose prototype is not plain", () => {
    const command = Object.create({ type: "catalog.read" });
    Object.assign(command, { version: null });

    expect(() => createIssuer<TestTenantRef>().issue({ ...readCall(), command })).toThrow(TypeError);
  });

  it("refuses symbol-keyed and non-enumerable values rather than dropping them", () => {
    const tenant = { scopeId: "scope" };
    Object.defineProperty(tenant, SYMBOL_KEY, { enumerable: true, value: { deep: 1 } });
    const hiddenTenant = { scopeId: "scope" };
    Object.defineProperty(hiddenTenant, "hidden", { enumerable: false, value: { deep: 1 } });

    expect(() => createIssuer<TestTenantRef>().issue({ ...readCall(), tenant })).toThrow(TypeError);
    expect(() => createIssuer<TestTenantRef>().issue({ ...readCall(), tenant: hiddenTenant })).toThrow(TypeError);
  });

  it("refuses a cyclic input with TypeError and leaves the caller unfrozen", () => {
    const cyclicTenant: { scopeId: string; self?: unknown } = { scopeId: "scope" };
    cyclicTenant.self = cyclicTenant;
    const command = { type: catalogCommand(catalogActions.read), version: null } as const satisfies ReadCommand;

    expect(() => createIssuer<TestTenantRef>().issue({ ...readCall(), command, tenant: cyclicTenant })).toThrow(
      TypeError
    );
    expect(Object.isFrozen(command)).toBe(false);
  });

  it("mutating an issued apply call throws TypeError", () => {
    const issued = createIssuer<TestTenantRef>().issue(applyCall());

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
    const issued = createIssuer<TestTenantRef>().issue(readCall());

    expect(() => {
      issued.command.version = 2;
    }).toThrow(TypeError);
  });

  it("isIssued is true only for the issued object", () => {
    const issuer = createIssuer<TestTenantRef>();
    const issued = issuer.issue(applyCall());

    expect(issuer.isIssued(issued)).toBe(true);
    expect(issuer.isIssued({ ...issued })).toBe(false);
    expect(issuer.isIssued(structuredClone(issued))).toBe(false);
    expect(issuer.isIssued(Object.freeze({ ...issued }))).toBe(false);
    expect(issuer.isIssued({ ...issued, tenant: OTHER_REF })).toBe(false);
  });

  it("a call issued by one issuer is not issued for another", () => {
    const issued = createIssuer<TestTenantRef>().issue(applyCall());

    expect(createIssuer<TestTenantRef>().isIssued(issued)).toBe(false);
  });
});
