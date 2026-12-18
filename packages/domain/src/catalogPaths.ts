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

export const opDefinitions = {
  grant: pathSegmentKinds.grant,
  limit: pathSegmentKinds.limit,
  namespace: pathSegmentKinds.namespace,
  plan: pathSegmentKinds.plan
} as const;

// Each definition owns its op list; they grow independently.
export const opNames = {
  grant: { create: "create", rename: "rename" },
  limit: { create: "create", rename: "rename" },
  namespace: { create: "create", edit: "edit", rename: "rename" },
  plan: { create: "create" }
} as const;
