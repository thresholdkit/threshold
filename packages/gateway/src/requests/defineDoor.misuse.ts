import { type RunCommand, catalogCommands } from "@thresholdkit/engine";
import { ok } from "@thresholdkit/utilities";

import type { Door, DoorCall } from "./defineDoor";

// Misuse of the Door that must not compile. Type-checked, never run.
export const runMisuse = async ({ call, door, either }: { call: DoorCall; door: Door; either: RunCommand["type"] }) => {
  const nothing = async () => ok({ input: {} });

  // The ledger takes nothing.
  await door.run({ ...call, action: catalogCommands.ledger, input: nothing });

  // @ts-expect-error the catalog is read at a version
  await door.run({ ...call, action: catalogCommands.read, input: nothing });

  // @ts-expect-error either of the two commands, with an input that only one of them takes
  await door.run({ ...call, action: either, input: nothing });
};
