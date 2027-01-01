import type { UnionOf } from "@thresholdkit/utilities";

// What a start does about a server's login that row level security does not hold: with `warn` it says so and goes on,
// with `refuse` it does not start.
export const loginPolicies = { refuse: "refuse", warn: "warn" } as const;

export type LoginPolicy = UnionOf<typeof loginPolicies>;
