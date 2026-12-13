import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: {
      "migration/apply": "src/migration/apply.ts",
      "migration/catalog": "src/migration/catalog.ts",
      "migration/ops": "src/migration/ops.ts",
      "migration/primitives": "src/migration/primitives.ts"
    }
  },
  test: { name: "migration-protocol" }
});
