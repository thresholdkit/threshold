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
  grant: pathSegmentKinds.grant
} as const;

// Each definition owns its op list; they grow independently.
export const opNames = {
  grant: { create: "create", rename: "rename" }
} as const;
