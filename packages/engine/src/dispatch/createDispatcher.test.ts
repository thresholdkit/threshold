import type { CatalogResponse, LedgerResponse } from "@thresholdkit/migration-protocol/catalog";

import { nook, ok } from "@thresholdkit/shared-utilities/output";
import { describe, expect, it, vi } from "vite-plus/test";

import type { Authorized } from "../engine";
import type { EngineStorage } from "../storagePort";

import {
  type CommandHandler,
  type CommandHandlers,
  type LedgerCommand,
  type ReadCommand,
  catalogActions,
  catalogCommand,
  catalogReadErrorCodes
} from "../engineCommand";
import { createDispatcher } from "./createDispatcher";
import { createIssuer } from "./createIssuer";
import { createStorageDouble } from "./storageDouble.testUtils";

type TestTenantRef = { scopeId: string };

const REF = { scopeId: "scope" } satisfies TestTenantRef;
const OTHER_REF = { scopeId: "other" } satisfies TestTenantRef;
const CATALOG = { grants: {}, limits: {}, namespaces: {}, plans: {}, version: null } satisfies CatalogResponse;
const LEDGER = [] satisfies LedgerResponse;
const READ_RESULT = ok({ catalog: CATALOG });
const LEDGER_RESULT = ok({ ledger: LEDGER });
const UNAUTHORIZED = { code: "unauthorized_call", ok: false };

const readCall = (): Authorized<ReadCommand, TestTenantRef> => ({
  actor: "actor",
  command: { type: catalogCommand(catalogActions.read), version: null },
  requestId: "request",
  tenant: REF
});

const ledgerCall = (): Authorized<LedgerCommand, TestTenantRef> => ({
  actor: "actor",
  command: { type: catalogCommand(catalogActions.ledger) },
  requestId: "request",
  tenant: REF
});

const setUp = () => {
  const storage = createStorageDouble<TestTenantRef>();
  const issuer = createIssuer<TestTenantRef>();
  const readHandler = vi.fn<CommandHandler<ReadCommand>>(async () => READ_RESULT);
  const ledgerHandler = vi.fn<CommandHandler<LedgerCommand>>(async () => LEDGER_RESULT);
  const handlers = {
    [catalogCommand(catalogActions.ledger)]: ledgerHandler,
    [catalogCommand(catalogActions.read)]: readHandler
  } satisfies CommandHandlers;
  const dispatcher = createDispatcher<TestTenantRef>({ handlers, isIssued: issuer.isIssued, storage: storage.storage });

  return { dispatcher, issuer, ledgerHandler, readHandler, storage };
};

describe("createDispatcher", () => {
  it("runs catalog.read in one read-only repeatable read transaction for the call's tenant", async () => {
    const { dispatcher, issuer, readHandler, storage } = setUp();
    const call = issuer.issue(readCall());

    await dispatcher.run(call);

    expect(storage.scopes).toEqual([
      expect.objectContaining({ accessMode: "read only", isolation: "repeatable read", tenant: REF })
    ]);
    expect(readHandler.mock.calls[0]?.[0]).toStrictEqual({
      actor: "actor",
      command: call.command,
      requestId: "request",
      tx: storage.tx
    });
  });

  it("passes the handler result through by reference", async () => {
    const { dispatcher, issuer, readHandler, storage } = setUp();
    const result = ok({ catalog: CATALOG });
    readHandler.mockResolvedValueOnce(result);
    const call = issuer.issue(readCall());

    expect(await dispatcher.run(call)).toBe(result);
    expect(storage.rollbackCount()).toBe(0);
  });

  it("runs catalog.ledger the same way", async () => {
    const { dispatcher, issuer, ledgerHandler, storage } = setUp();
    const call = issuer.issue(ledgerCall());

    await dispatcher.run(call);

    expect(storage.scopes).toEqual([
      expect.objectContaining({ accessMode: "read only", isolation: "repeatable read", tenant: REF })
    ]);
    expect(ledgerHandler.mock.calls[0]?.[0]).toStrictEqual({
      actor: "actor",
      command: call.command,
      requestId: "request",
      tx: storage.tx
    });
  });

  it("refuses an unissued call", async () => {
    const { dispatcher, readHandler, storage } = setUp();

    expect(await dispatcher.run(readCall())).toStrictEqual(UNAUTHORIZED);
    expect(storage.scopes).toHaveLength(0);
    expect(readHandler).not.toHaveBeenCalled();
  });

  it("refuses an object that inherits from an issued call", async () => {
    const { dispatcher, issuer, readHandler, storage } = setUp();
    const forged: Authorized<ReadCommand, TestTenantRef> = Object.create(issuer.issue(readCall()));

    expect(await dispatcher.run(forged)).toStrictEqual(UNAUTHORIZED);
    expect(storage.scopes).toHaveLength(0);
    expect(readHandler).not.toHaveBeenCalled();
  });

  it("refuses a modified copy of an issued call", async () => {
    const { dispatcher, issuer, readHandler, storage } = setUp();
    const issued = issuer.issue(readCall());

    expect(await dispatcher.run({ ...issued, tenant: OTHER_REF })).toStrictEqual(UNAUTHORIZED);
    expect(storage.scopes).toHaveLength(0);
    expect(readHandler).not.toHaveBeenCalled();
  });

  it("rolls back a failed result and still returns it", async () => {
    const { dispatcher, issuer, readHandler, storage } = setUp();
    const failure = nook({ code: catalogReadErrorCodes.versionNotFound, message: "Version 4 does not exist." });
    readHandler.mockResolvedValueOnce(failure);
    const call = issuer.issue(readCall());

    const result = await dispatcher.run(call);

    expect(result).toBe(failure);
    expect(result).not.toBeInstanceOf(Error);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("surfaces the storage's own error when storage wraps instead of rethrowing", async () => {
    // Documents the storagePort contract: only an unchanged rethrow lets the failure result reach the caller.
    const { tx } = createStorageDouble<TestTenantRef>();
    const wrapping: EngineStorage<TestTenantRef> = {
      tenantScoped: async ({ work }) => {
        try {
          return await work(tx);
        } catch {
          throw new Error("wrapped by storage");
        }
      }
    };
    const issuer = createIssuer<TestTenantRef>();
    const failure = nook({ code: catalogReadErrorCodes.versionNotFound, message: "missing" });
    const handlers = {
      [catalogCommand(catalogActions.ledger)]: vi.fn<CommandHandler<LedgerCommand>>(async () => LEDGER_RESULT),
      [catalogCommand(catalogActions.read)]: vi.fn<CommandHandler<ReadCommand>>(async () => failure)
    } satisfies CommandHandlers;
    const dispatcher = createDispatcher<TestTenantRef>({ handlers, isIssued: issuer.isIssued, storage: wrapping });

    const call = issuer.issue(readCall());

    await expect(dispatcher.run(call)).rejects.toThrow("wrapped by storage");
  });

  it("lets an unexpected error escape and rolls back", async () => {
    const { dispatcher, issuer, readHandler, storage } = setUp();
    readHandler.mockRejectedValueOnce(new Error("boom"));
    const call = issuer.issue(readCall());

    await expect(dispatcher.run(call)).rejects.toThrow("boom");
    expect(storage.rollbackCount()).toBe(1);
  });

  it("rejects an apply call at compile time", async () => {
    const { dispatcher } = setUp();
    const unissuedApply = {
      actor: "actor",
      command: {
        request: { dryRun: false, expectedHeadVersion: null, files: [] },
        type: catalogCommand(catalogActions.apply)
      },
      requestId: "request",
      tenant: REF
    };

    // @ts-expect-error catalog.apply is not a run command
    expect(await dispatcher.run(unissuedApply)).toStrictEqual(UNAUTHORIZED);
  });

  it("rejects a call whose tenant does not match the dispatcher's tenant type at compile time", async () => {
    const { dispatcher, storage } = setUp();
    const nullTenantCall = createIssuer<null>().issue({ ...readCall(), tenant: null });

    // @ts-expect-error a null tenant does not match the dispatcher's tenant type
    expect(await dispatcher.run(nullTenantCall)).toStrictEqual(UNAUTHORIZED);
    expect(storage.scopes).toHaveLength(0);
  });

  it("requires a handler for every run command at compile time", () => {
    const { readHandler, storage, issuer } = setUp();
    const incompleteHandlers = { [catalogCommand(catalogActions.read)]: readHandler };

    const dispatcher = createDispatcher<TestTenantRef>({
      // @ts-expect-error catalog.ledger handler is missing
      handlers: incompleteHandlers,
      isIssued: issuer.isIssued,
      storage: storage.storage
    });

    expect(dispatcher.run).toBeTypeOf("function");
  });
});
