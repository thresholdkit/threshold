import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/index.ts", "src/migration.ts", "src/testing.ts", "src/bin.ts"]
  },
  test: { name: "node" }
});
