import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

const INTEGRATION_TIMEOUT_MS = 60_000;
const CONFIG_DIRECTORY = fileURLToPath(new URL(".", import.meta.url));
const INTEGRATION_TEST_PATTERNS = ["apps/*/src/**/*.integration.test.ts", "packages/*/src/**/*.integration.test.ts"];
const SCOPE_PREFIX = "@thresholdkit/";

const listPackageDirectories = (): string[] => {
  const directories = INTEGRATION_TEST_PATTERNS.flatMap((pattern) =>
    globSync(pattern, { cwd: CONFIG_DIRECTORY }).map((file) => file.slice(0, file.indexOf("/src/")))
  );
  return directories.filter((directory, index) => directories.indexOf(directory) === index);
};

const readPackageName = (packageDirectory: string): string => {
  const manifest: { name?: unknown } = JSON.parse(
    readFileSync(join(CONFIG_DIRECTORY, packageDirectory, "package.json"), "utf8")
  );
  if (typeof manifest.name !== "string") {
    throw new Error(`${packageDirectory}/package.json has no name`);
  }
  return manifest.name.replace(SCOPE_PREFIX, "");
};

const createIntegrationProject = (packageDirectory: string) => ({
  extends: true,
  test: {
    include: [`${packageDirectory}/src/**/*.integration.test.ts`],
    name: `${readPackageName(packageDirectory)}:integration`
  }
});

export default defineConfig({
  test: {
    fileParallelism: true,
    globalSetup: ["tools/postgresContainer.testUtils.ts", "tools/newestPostgresContainer.testUtils.ts"],
    hookTimeout: INTEGRATION_TIMEOUT_MS,
    projects: listPackageDirectories().map(createIntegrationProject),
    testTimeout: INTEGRATION_TIMEOUT_MS
  }
});
