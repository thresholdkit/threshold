import { CreateTableNode } from "kysely";
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import { createNodeRecordingDb } from "../testing/nodeRecorder.testUtils";
import { engineTrack } from "./engineTrack";

const MIGRATIONS_FOLDER = new URL("migrations/", import.meta.url);
const MIGRATION_COUNT = 5;
const TYPESCRIPT_SUFFIX = /\.ts$/;

describe("engineTrack", () => {
  it("registers every migration file under its file name", async () => {
    const files = readdirSync(MIGRATIONS_FOLDER).flatMap((file) =>
      file.endsWith(".ts") ? [file.replace(TYPESCRIPT_SUFFIX, "")] : []
    );

    const registered = Object.keys(await engineTrack.provider.getMigrations());

    expect(registered.toSorted()).toStrictEqual(files.toSorted());
    expect(registered).toHaveLength(MIGRATION_COUNT);
  });

  it("is a scoped track on the engine schema", () => {
    expect(engineTrack).toMatchObject({ name: "engine", schema: "engine", tenancy: "scoped" });
  });

  // A scoped track is rewritten per tenant, which needs each constraint named at table level. The catalog cannot show
  // where one was declared.
  it("names every constraint at table level", async () => {
    const { db, nodes } = createNodeRecordingDb();

    for (const migration of Object.values(await engineTrack.provider.getMigrations())) {
      await migration.up(db);
    }

    const created = nodes.filter((node) => CreateTableNode.is(node));
    const constraints = created.flatMap((node) => node.constraints ?? []);
    const columns = created.flatMap((node) => node.columns);

    expect(constraints.length).toBeGreaterThan(0);
    expect(constraints.filter(({ name }) => name === undefined)).toStrictEqual([]);
    expect(columns.filter(({ primaryKey, references, unique }) => primaryKey || unique || references)).toStrictEqual(
      []
    );
  });
});
