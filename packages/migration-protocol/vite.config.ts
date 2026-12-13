import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

const migrationDirectory = fileURLToPath(new URL("src/migration", import.meta.url));

// Keyed by output path so the build keeps the `dist/migration/` folder that the package exports map points at.
const migrationEntries = readdirSync(migrationDirectory).flatMap((file) =>
  file.endsWith(".ts") && !file.endsWith(".test.ts")
    ? [[`migration/${file.slice(0, -".ts".length)}`, `${migrationDirectory}/${file}`]]
    : []
);

export default defineConfig({
  pack: {
    entry: Object.fromEntries(migrationEntries)
  },
  test: { name: "migration-protocol" }
});
