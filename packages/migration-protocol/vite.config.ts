import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/*.ts", "!src/*.test.ts", "!src/*.testUtils.ts"]
  },
  test: { name: "migration-protocol" }
});
