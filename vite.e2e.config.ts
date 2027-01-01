import { defineConfig } from "vite-plus";

// The tests speak HTTP to servers that are already running: whoever runs them starts those.
const E2E_TIMEOUT_MS = 60_000;

export default defineConfig({
  test: {
    // The files share one instance, and a test may move its ownership.
    fileParallelism: false,
    include: ["apps/*/src/**/*.e2e.test.ts", "packages/*/src/**/*.e2e.test.ts"],
    name: "e2e",
    testTimeout: E2E_TIMEOUT_MS
  }
});
