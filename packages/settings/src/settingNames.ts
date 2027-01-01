import type { UnionOf } from "@thresholdkit/utilities";

export const settingNames = {
  apiDocs: "API_DOCS",
  autoMigrate: "AUTO_MIGRATE",
  databaseHost: "DATABASE_HOST",
  databaseMaintenancePassword: "DATABASE_MAINTENANCE_PASSWORD",
  databaseMaintenancePasswordFile: "DATABASE_MAINTENANCE_PASSWORD_FILE",
  databaseMaintenanceUrl: "DATABASE_MAINTENANCE_URL",
  databaseMaintenanceUser: "DATABASE_MAINTENANCE_USER",
  databaseName: "DATABASE_NAME",
  databasePassword: "DATABASE_PASSWORD",
  databasePasswordFile: "DATABASE_PASSWORD_FILE",
  databasePoolSize: "DATABASE_POOL_SIZE",
  databasePort: "DATABASE_PORT",
  databaseSslmode: "DATABASE_SSLMODE",
  databaseUrl: "DATABASE_URL",
  databaseUser: "DATABASE_USER",
  port: "PORT",
  rootKeyPath: "ROOT_KEY_PATH",
  seedKeyHash: "SEED_KEY_HASH",
  seedKeyHashFile: "SEED_KEY_HASH_FILE"
} as const;

export type SettingName = UnionOf<typeof settingNames>;
