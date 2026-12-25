import { defineConfig } from "vite-plus";

// Seeding a large database takes longer than any integration test.
const BENCHMARK_TIMEOUT_MS = 300_000;

export default defineConfig({
  test: {
    benchmark: { include: ["apps/*/src/**/*.benchmark.ts", "packages/*/src/**/*.benchmark.ts"] },
    // Files that run side by side would time each other's load.
    fileParallelism: false,
    globalSetup: ["tools/postgresContainer.testUtils.ts"],
    hookTimeout: BENCHMARK_TIMEOUT_MS,
    name: "benchmark",
    // Always the reporter that prints the table of timings, which the quieter ones leave out.
    reporters: ["default"],
    testTimeout: BENCHMARK_TIMEOUT_MS
  }
});
