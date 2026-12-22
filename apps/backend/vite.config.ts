import { defineConfig } from "vite-plus";

export default defineConfig({
  test: { exclude: ["**/node_modules/**", "**/*.integration.test.ts"], name: "backend" }
});
