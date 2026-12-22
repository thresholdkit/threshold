import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import {
  type commandTransactions,
  type CommandHandlers,
  type CommandResult,
  type EngineCommand,
  type LedgerCommand,
  type ReadCommand,
  catalogCommands
} from "./engineCommand";

describe("engineCommand", () => {
  it("derives the command union from the catalog commands", () => {
    expectTypeOf<EngineCommand["type"]>().toEqualTypeOf<"catalog.apply" | "catalog.ledger" | "catalog.read">();
    expectTypeOf<keyof CommandHandlers>().toEqualTypeOf<"catalog.ledger" | "catalog.read">();
    expectTypeOf<keyof typeof commandTransactions>().toEqualTypeOf<"catalog.ledger" | "catalog.read">();
    expectTypeOf<CommandResult<LedgerCommand>>().not.toEqualTypeOf<CommandResult<ReadCommand>>();
  });

  it("rejects unknown names and wrong command types at compile time", () => {
    // @ts-expect-error unknown command name
    expect(catalogCommands.delete).toBeUndefined();
    // @ts-expect-error catalog.apply is not a handled run command
    const handlers: CommandHandlers = { [catalogCommands.apply]: () => undefined };
    // @ts-expect-error a ledger command cannot carry the read type
    const command = { type: "catalog.read" } as const satisfies LedgerCommand;

    expect(handlers).toBeDefined();
    expect(command).toBeDefined();
  });
});
