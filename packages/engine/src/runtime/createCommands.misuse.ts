import { createCommands } from "./createCommands";

// @ts-expect-error a name outside the list is not a command
export const unknownCommand = createCommands("catalog", ["read"]).edit;
