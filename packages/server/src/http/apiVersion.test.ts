// What a client that knows only the host can rely on: the versions of the API are said.
import { defineComposition, defineTenancy, instanceOnly } from "@thresholdkit/gateway";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { createApp } from "./createApp";

const composition = defineComposition({
  modules: [],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});
const statuses = { notFound: 404 } as const;

// An app whose Door is never reached.
const startApp = () =>
  createApp({
    onError: vi.fn(),
    threshold: { act: vi.fn(), apply: vi.fn(), composition, ping: vi.fn(), run: vi.fn() }
  });

describe("a version that the server does not have", () => {
  it.each([
    { method: "GET", path: "/threshold/v2/roles" },
    { method: "POST", path: "/threshold/v9/catalog/apply" },
    { method: "GET", path: "/v2/pages" },
    { method: "DELETE", path: "/v0" }
  ])("answers $method $path with the versions that it has, without a key", async ({ method, path }) => {
    const response = await startApp().request(path, { method });

    expect(response.status).toBe(statuses.notFound);
    expect(await response.json()).toStrictEqual({
      code: "unsupported_api_version",
      message: "The server does not have this version of the API.",
      requestId: response.headers.get("Threshold-Request-Id"),
      supportedVersions: ["v1"]
    });
  });

  it.each(["/v1/unknown", "/unknown", "/version/roles", "/threshold", "/threshold/v1/unknown", "/threshold/roles"])(
    "is not what %s asks for",
    async (path) => {
      const response = await startApp().request(path);

      expect(response.status).toBe(statuses.notFound);
      expect(await response.json()).toMatchObject({ code: "not_found" });
    }
  );
});
