import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/index.ts"]
  },
  test: { name: "migration-protocol" }
});
