import { type CommandHandlers, catalogCommands } from "./engineCommand";

export const handlers: Partial<CommandHandlers> = {
  // @ts-expect-error an apply is not handled as a run command
  [catalogCommands.apply]: async () => undefined
};
