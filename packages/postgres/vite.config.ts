import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: {
      instanceGate: "src/instanceGate.ts",
      "locks/advisoryLocks": "src/locks/advisoryLocks.ts",
      "locks/lockRegistry": "src/locks/lockRegistry.ts",
      pools: "src/pools.ts",
      "tracks/componentDescriptor": "src/tracks/componentDescriptor.ts"
    }
  },
  test: { exclude: ["**/node_modules/**", "**/*.integration.test.ts"], name: "postgres" }
});
