import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import {
  type commandTransactions,
  type CommandHandlers,
  type CommandResult,
  type EngineCommand,
  type LedgerCommand,
  type ReadCommand,
  catalogActions,
  catalogCommand,
  commandScopes,
  scopedCommand
} from "./engineCommand";

describe("engineCommand", () => {
  it("builds a literal scoped command type", () => {
    const readType = catalogCommand(catalogActions.read);

    expect(readType).toBe("catalog.read");
    expectTypeOf(readType).toEqualTypeOf<"catalog.read">();
    expectTypeOf(scopedCommand({ action: "x", scope: commandScopes.catalog })).toEqualTypeOf<"catalog.x">();
  });

  it("derives the command union from the catalog actions", () => {
    expectTypeOf<EngineCommand["type"]>().toEqualTypeOf<"catalog.apply" | "catalog.ledger" | "catalog.read">();
    expectTypeOf<keyof CommandHandlers>().toEqualTypeOf<"catalog.ledger" | "catalog.read">();
    expectTypeOf<keyof typeof commandTransactions>().toEqualTypeOf<"catalog.ledger" | "catalog.read">();
    expectTypeOf<CommandResult<LedgerCommand>>().not.toEqualTypeOf<CommandResult<ReadCommand>>();
  });

  it("rejects wrong scope or action pairs at compile time", () => {
    // @ts-expect-error unknown action
    catalogCommand("delete");
    // @ts-expect-error scope prefix is not part of the action
    catalogCommand("catalog.read");
    // @ts-expect-error catalog.apply is not a handled run command
    const handlers: CommandHandlers = { [catalogCommand(catalogActions.apply)]: () => undefined };
    // @ts-expect-error a ledger command cannot carry the read type
    const command = { type: "catalog.read" } as const satisfies LedgerCommand;

    expect(handlers).toBeDefined();
    expect(command).toBeDefined();
  });
});
