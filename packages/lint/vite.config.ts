import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/plugin.ts", "src/config.ts"]
  },
  test: { name: "lint" }
});
