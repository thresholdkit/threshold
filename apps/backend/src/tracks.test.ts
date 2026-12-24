import { defineThresholdModule } from "@thresholdkit/gateway";
import { describe, expect, it } from "vite-plus/test";

import { tracks, tracksOf } from "./tracks";

const QUOTA_SCHEMA = "quota";

const quotaTrack = {
  name: "quota",
  provider: { getMigrations: async () => ({}) },
  schema: QUOTA_SCHEMA,
  tenancy: "instance"
} as const;

const quotaModule = defineThresholdModule({ name: "quota", scopeKinds: ["instance"], track: quotaTrack });
const noTrackModule = defineThresholdModule({ name: "notrack", scopeKinds: ["instance"] });

const namesOf = (list: Parameters<typeof tracksOf>[0]) => tracksOf(list).map(({ name }) => name);

describe("the app's tracks", () => {
  it("are the engine's and then the gateway's, with no module tracks", () => {
    expect(tracks.map(({ name }) => name)).toStrictEqual(["engine", "gateway"]);
  });
});

describe("tracksOf", () => {
  it("puts a module's track after the built-in tracks", () => {
    expect(namesOf([quotaModule])).toStrictEqual(["engine", "gateway", "quota"]);
  });

  it("adds nothing for a module without a track", () => {
    expect(namesOf([noTrackModule])).toStrictEqual(["engine", "gateway"]);
  });
});
