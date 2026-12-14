export type AllowedEdges = Readonly<Record<string, readonly string[]>>;

// Direct dependencies each open package may declare on other workspace packages.
// A package absent from the map may declare no @thresholdkit/* workspace dependency.
export const allowedEdges: AllowedEdges = {
  "@thresholdkit/backend": ["@thresholdkit/server", "@thresholdkit/gateway", "@thresholdkit/postgres"],
  "@thresholdkit/domain": ["@thresholdkit/shared-utilities"],
  "@thresholdkit/engine": [
    "@thresholdkit/migration-protocol",
    "@thresholdkit/domain",
    "@thresholdkit/shared-utilities"
  ],
  "@thresholdkit/gateway": ["@thresholdkit/engine", "@thresholdkit/postgres"],
  "@thresholdkit/instance-ops": ["@thresholdkit/gateway", "@thresholdkit/postgres"],
  "@thresholdkit/lint": ["@thresholdkit/shared-utilities"],
  "@thresholdkit/migration-contract": [],
  "@thresholdkit/migration-protocol": ["@thresholdkit/domain"],
  "@thresholdkit/migrator-testkit": [],
  "@thresholdkit/node": ["@thresholdkit/migration-protocol"],
  "@thresholdkit/postgres": ["@thresholdkit/shared-utilities", "@thresholdkit/engine"],
  "@thresholdkit/postgres-testkit": [],
  "@thresholdkit/router": ["@thresholdkit/shared-utilities"],
  "@thresholdkit/server": ["@thresholdkit/gateway", "@thresholdkit/instance-ops", "@thresholdkit/engine"],
  "@thresholdkit/shared-utilities": [],
  "@thresholdkit/tsconfig": []
};
