import type { CatalogResponse, LedgerResponse } from "@thresholdkit/migration-protocol";

import { nook, ok } from "@thresholdkit/utilities";
import { type Mock, describe, expect, it, vi } from "vite-plus/test";

import type { Authorized } from "../runtime/engine";

import {
  type CommandHandler,
  type CommandHandlers,
  type LedgerCommand,
  type ReadCommand,
  type RunCommand,
  catalogCommands,
  catalogReadErrorCodes
} from "../runtime/engineCommand";
import { createStorageDouble } from "../testing/storageDouble.testUtils";
import { createDispatcher } from "./createDispatcher";
import { createIssuer } from "./createIssuer";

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
  command: { type: catalogCommands.read, version: null },
  requestId: "request",
  tenant: REF
});

const ledgerCall = (): Authorized<LedgerCommand, TestTenantRef> => ({
  actor: "actor",
  command: { type: catalogCommands.ledger },
  requestId: "request",
  tenant: REF
});

const setUp = ({ beforeRollbackSettles }: { beforeRollbackSettles?: () => Promise<void> } = {}) => {
  const storage = createStorageDouble<TestTenantRef>({ beforeRollbackSettles });
  const issuer = createIssuer<TestTenantRef>();
  const readHandler = vi.fn<CommandHandler<ReadCommand>>(async () => READ_RESULT);
  const ledgerHandler = vi.fn<CommandHandler<LedgerCommand>>(async () => LEDGER_RESULT);
  const handlers = {
    [catalogCommands.ledger]: ledgerHandler,
    [catalogCommands.read]: readHandler
  } satisfies CommandHandlers;
  const dispatcher = createDispatcher<TestTenantRef>({ handlers, isIssued: issuer.isIssued, storage: storage.storage });

  return { dispatcher, issuer, ledgerHandler, readHandler, storage };
};

describe("createDispatcher", () => {
  it.each<{
    command: string;
    handlerOf: (fixture: ReturnType<typeof setUp>) => Mock;
    toCall: () => Authorized<RunCommand, TestTenantRef>;
  }>([
    { command: catalogCommands.read, handlerOf: ({ readHandler }) => readHandler, toCall: readCall },
    { command: catalogCommands.ledger, handlerOf: ({ ledgerHandler }) => ledgerHandler, toCall: ledgerCall }
  ])(
    "runs $command in one read-only repeatable read transaction for the call's tenant",
    async ({ handlerOf, toCall }) => {
      const fixture = setUp();
      const { dispatcher, issuer, storage } = fixture;
      const call = issuer.issue(toCall());

      await dispatcher.run(call);

      expect(storage.scopes).toEqual([
        expect.objectContaining({ accessMode: "read only", isolation: "repeatable read", tenant: REF })
      ]);
      expect(handlerOf(fixture).mock.calls[0]?.[0]).toStrictEqual({
        actor: "actor",
        command: call.command,
        requestId: "request",
        tx: storage.tx
      });
    }
  );

  it("passes the handler result through by reference", async () => {
    const { dispatcher, issuer, readHandler, storage } = setUp();
    const result = ok({ catalog: CATALOG });
    readHandler.mockResolvedValueOnce(result);
    const call = issuer.issue(readCall());

    expect(await dispatcher.run(call)).toBe(result);
    expect(storage.commitCount()).toBe(1);
    expect(storage.rollbackCount()).toBe(0);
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
    expect(storage.commitCount()).toBe(0);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("lets an unexpected error escape and rolls back", async () => {
    const { dispatcher, issuer, readHandler, storage } = setUp();
    readHandler.mockRejectedValueOnce(new Error("boom"));
    const call = issuer.issue(readCall());

    await expect(dispatcher.run(call)).rejects.toThrow("boom");
    expect(storage.commitCount()).toBe(0);
    expect(storage.rollbackCount()).toBe(1);
  });

  it("rejects instead of returning a failure whose rollback failed", async () => {
    const lost = new Error("The rollback failed.");
    const { dispatcher, issuer, readHandler } = setUp({ beforeRollbackSettles: async () => Promise.reject(lost) });
    readHandler.mockResolvedValueOnce(
      nook({ code: catalogReadErrorCodes.versionNotFound, message: "Version 4 does not exist." })
    );

    const call = issuer.issue(readCall());

    await expect(dispatcher.run(call)).rejects.toBe(lost);
  });
});
