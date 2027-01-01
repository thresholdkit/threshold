import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: { bin: "src/bin.ts" }
  },
  test: { exclude: ["**/node_modules/**", "**/*.integration.test.ts", "**/*.e2e.test.ts"], name: "setup" }
});
