import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { readTestConnection } from "./testConnection";

const stubConnection = ({ password, port = "5433" }: { password: string | undefined; port?: string }) => {
  vi.stubEnv("INTEGRATION_POSTGRES_HOST", "db.test");
  vi.stubEnv("INTEGRATION_POSTGRES_PORT", port);
  vi.stubEnv("INTEGRATION_POSTGRES_USER", "fixture");
  vi.stubEnv("INTEGRATION_POSTGRES_PASSWORD", password);
};

describe("readTestConnection", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads the four variables", () => {
    stubConnection({ password: "fixture" });

    expect(readTestConnection()).toStrictEqual({ host: "db.test", password: "fixture", port: 5433, user: "fixture" });
  });

  it("names the integration command when a variable is missing", () => {
    stubConnection({ password: undefined });

    expect(() => readTestConnection()).toThrow("vp run test:integration");
  });

  it.each(["", "abc", "0", "65536", "54.32", "-1"])("rejects the port %j", (port) => {
    stubConnection({ password: "fixture", port });

    expect(() => readTestConnection()).toThrow("vp run test:integration");
  });
});
