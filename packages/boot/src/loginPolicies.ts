import type { UnionOf } from "@thresholdkit/utilities";

// What a start does about a finding on the server's login: with `warn` it says so and goes on, with `refuse` it does not
// start.
export const loginPolicies = { refuse: "refuse", warn: "warn" } as const;

export type LoginPolicy = UnionOf<typeof loginPolicies>;
