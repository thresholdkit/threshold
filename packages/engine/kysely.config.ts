import { DUMMY_DIALECT_CONFIG, defineConfig } from "kysely-ctl";

// Only the migration commands connect, and this package's migrations are created, not applied, from the CLI.
export default defineConfig({
  dialect: "pg",
  dialectConfig: DUMMY_DIALECT_CONFIG,
  migrations: { migrationFolder: "./src/database/migrations" }
});
