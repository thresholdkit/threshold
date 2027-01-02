import { type CommandHandlers, catalogCommands } from "../runtime/engineCommand";
import { catalogLedger } from "./catalogLedger";
import { catalogRead } from "./catalogRead";

export const catalogCommandHandlers = {
  [catalogCommands.ledger]: catalogLedger,
  [catalogCommands.read]: catalogRead
} satisfies CommandHandlers;
