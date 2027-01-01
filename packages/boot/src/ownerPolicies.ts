import type { UnionOf } from "@thresholdkit/utilities";

// Who may create the first owner of an instance. With `onStart` a server does when it starts, and the setup does too.
// With `setupOnly` only the setup does, from a seed key.
export const ownerPolicies = { onStart: "on_start", setupOnly: "setup_only" } as const;

export type OwnerPolicy = UnionOf<typeof ownerPolicies>;

// What runs the steps that create the first owner.
export const bootCommands = { setup: "setup", start: "start" } as const;

export type BootCommand = UnionOf<typeof bootCommands>;
