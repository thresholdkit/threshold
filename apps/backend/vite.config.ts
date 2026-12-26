import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    // An app is run, not imported.
    dts: false,
    entry: ["src/main.ts"]
  },
  test: { exclude: ["**/node_modules/**", "**/*.integration.test.ts"], name: "backend" }
});
