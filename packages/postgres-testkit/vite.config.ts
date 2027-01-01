import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: { index: "src/index.ts", vitest: "src/itWithDatabase.ts" }
  },
  test: { exclude: ["**/node_modules/**", "**/*.integration.test.ts", "**/*.e2e.test.ts"], name: "postgres-testkit" }
});
