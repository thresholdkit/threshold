import { readdirSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { gatewayTrack } from "./gatewayTrack";

const MIGRATIONS_FOLDER = new URL("migrations/", import.meta.url);
const TYPESCRIPT_SUFFIX = /\.ts$/;

describe("gatewayTrack", () => {
  it("registers every migration file under its file name", async () => {
    const files = readdirSync(MIGRATIONS_FOLDER).map((file) => file.replace(TYPESCRIPT_SUFFIX, ""));

    expect(Object.keys(await gatewayTrack.provider.getMigrations())).toStrictEqual(files.toSorted());
  });

  it("belongs to the instance, not to a tenant", () => {
    expect(gatewayTrack).toMatchObject({ name: "gateway", schema: "gateway", tenancy: "instance" });
  });
});
