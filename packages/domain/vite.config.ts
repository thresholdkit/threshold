import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/applyMessages.ts", "src/catalogPaths.ts", "src/ledger.ts"]
  },
  test: { name: "domain" }
});
