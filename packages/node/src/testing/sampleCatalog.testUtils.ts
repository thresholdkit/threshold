import type { CatalogResponse } from "@thresholdkit/migration-protocol";

// `sampleStructure.testUtils.ts` is the rendering of this catalog.
export const sampleCatalog = {
  grants: {
    ["__proto__"]: { type: "boolean" },
    // Under a `constructor` key TypeScript widens the literal.
    constructor: { type: "boolean" as const },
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
} satisfies Pick<CatalogResponse, "grants" | "version">;
