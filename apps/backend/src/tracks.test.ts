import { defineThresholdModule } from "@thresholdkit/gateway";
import { describe, expect, it } from "vite-plus/test";

import { tracksOf } from "./tracks";

const QUOTA_SCHEMA = "quota";

const quotaTrack = {
  name: "quota",
  provider: { getMigrations: async () => ({}) },
  schema: QUOTA_SCHEMA,
  tenancy: "instance"
} as const;

const quotaModule = defineThresholdModule({ name: "quota", scopeKinds: ["instance"], track: quotaTrack });
const noTrackModule = defineThresholdModule({ name: "notrack", scopeKinds: ["instance"] });

describe("tracksOf", () => {
  // A module's migrations write to the gateway's tables, so they run after them.
  it("puts the tracks of the modules that have one after the built-in tracks", () => {
    expect(tracksOf([noTrackModule, quotaModule]).map(({ name }) => name)).toStrictEqual([
      "engine",
      "gateway",
      "quota"
    ]);
  });
});
