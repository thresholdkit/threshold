import { type CommandHandlers, catalogCommands } from "../runtime/engineCommand";
import { catalogLedger } from "./catalogLedger";
import { emptyCatalogRead } from "./emptyCatalogRead";

export const catalogCommandHandlers = {
  [catalogCommands.ledger]: catalogLedger,
  [catalogCommands.read]: emptyCatalogRead
} satisfies CommandHandlers;
