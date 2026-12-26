import { defineComposition, defineTenancy, instanceOnly } from "@thresholdkit/gateway";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { runStartCommand } from "./runStartCommand";

const composition = defineComposition({
  modules: [],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("runStartCommand", () => {
  it.each([
    { env: { PORT: "none" }, expected: /^PORT: .* \(from the environment\)$/u, what: "a wrong value" },
    {
      env: {
        DATABASE_PASSWORD_FILE: "/no/such/password",
        DATABASE_URL: "postgres://app@localhost:5432/threshold"
      },
      expected: /^DATABASE_PASSWORD_FILE \(from the environment\): /u,
      what: "a password that cannot be read"
    }
  ])("names the source of $what", async ({ env, expected }) => {
    for (const [name, value] of Object.entries(env)) {
      vi.stubEnv(name, value);
    }
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    await runStartCommand({ composition });

    expect(error).toHaveBeenCalledWith(expect.stringMatching(expected));
  });
});
