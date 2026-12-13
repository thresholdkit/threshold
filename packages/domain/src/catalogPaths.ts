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

export const opNames = {
  create: "create",
  edit: "edit",
  rename: "rename"
} as const;
