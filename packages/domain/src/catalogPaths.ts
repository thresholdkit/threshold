import type { UnionOf } from "@thresholdkit/shared-utilities/types";

// Objects rather than arrays: UnionOf indexes every key, which on an array would also include `length` and methods.

export const pathSegmentKinds = {
  cap: "cap",
  capacity: "capacity",
  dimension: "dimension",
  grant: "grant",
  layer: "layer",
  limit: "limit",
  namespace: "namespace",
  plan: "plan",
  pool: "pool",
  rule: "rule",
  value: "value",
  window: "window"
} as const;

export type PathSegmentKind = UnionOf<typeof pathSegmentKinds>;

export const opDefinitions = {
  grant: pathSegmentKinds.grant,
  limit: pathSegmentKinds.limit,
  namespace: pathSegmentKinds.namespace,
  plan: pathSegmentKinds.plan
} as const;

export type OpDefinition = UnionOf<typeof opDefinitions>;

export const opNames = {
  create: "create",
  edit: "edit",
  rename: "rename"
} as const;
