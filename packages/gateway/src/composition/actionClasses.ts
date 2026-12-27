import type { UnionOf } from "@thresholdkit/utilities";

export const actionClasses = {
  /** Changes structure or access, such as creating a key or granting a role. */
  management: "management",
  /** Day-to-day use of what is set up, such as applying the catalog. */
  operation: "operation",
  /** Looks at how things are set up, such as listing keys, roles or bindings, or reading the catalog. */
  read: "read",
  /** Takes access away or hands over control, such as revoking a key or transferring ownership. */
  security: "security"
} as const;

export type ActionClass = UnionOf<typeof actionClasses>;
