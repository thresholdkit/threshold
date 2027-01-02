export const structure = {
  grants: {
    "history-days": { max: 365, min: 1, type: "number", valueType: "integer" },
    models: { options: ["gpt", "claude"], type: "enumSet" },
    sso: { type: "boolean" },
    storage: { max: null, min: 0.5, type: "number", valueType: "decimal" },
    tier: { options: ["standard", "priority"], type: "enum" }
  },
  version: 1
} as const;
