import { defineConfig } from "vite-plus";

const INTEGRATION_TIMEOUT_MS = 60_000;

export default defineConfig({
  test: {
    fileParallelism: true,
    globalSetup: ["tools/postgresContainer.testUtils.ts"],
    hookTimeout: INTEGRATION_TIMEOUT_MS,
    include: ["packages/*/src/**/*.integration.test.ts"],
    name: "integration",
    testTimeout: INTEGRATION_TIMEOUT_MS
  }
});
