import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: {
      engine: "src/engine.ts",
      engineCommand: "src/engineCommand.ts",
      pgErrors: "src/pgErrors.ts",
      storagePort: "src/storagePort.ts"
    }
  },
  test: { name: "engine" }
});
