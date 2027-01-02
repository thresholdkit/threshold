export const structure = {
  grants: {
    ["__proto__"]: { type: "boolean" },
    constructor: { type: "boolean" },
    "history-days": { max: 365, min: 1, type: "number", valueType: "integer" },
    models: { options: ["gpt", "claude"], type: "enumSet" },
    regions: {
      options: [
        "europe-north",
        "europe-west",
        "africa-south",
        "asia-northeast",
        "asia-southeast",
        "america-north",
        "america-south",
        "oceania-east"
      ],
      type: "enumSet"
    },
    sso: { type: "boolean" },
    storage: { max: null, min: 0.5, type: "number", valueType: "decimal" },
    tier: { options: ["standard", "priority"], type: "enum" }
  },
  version: 3
} as const;
