import { engineTrack } from "@thresholdkit/engine";
import { prepareStorage, reconcileModes } from "@thresholdkit/postgres";
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { generate, PostgresDialect } from "kysely-codegen";
import { writeFileSync } from "node:fs";

import startIntegrationPostgres from "../postgresContainer.testUtils";

const OUTPUT_FILE = new URL("../../packages/engine/src/engineDb.ts", import.meta.url);
const ENGINE_SCHEMA = "engine";
const GENERATED_ROOT_NAME = "DB";
const ROOT_NAME = "EngineDB";
const EXPORTED_DECLARATION = /^export (?:type|interface|enum) (?<name>\w+)/;

const EXPORT_PREFIX = "export ";

const privatizeLine = (line: string) => {
  const name = EXPORTED_DECLARATION.exec(line)?.groups?.name;

  if (name === undefined) {
    return line;
  }

  return name === GENERATED_ROOT_NAME ? line.replace(GENERATED_ROOT_NAME, ROOT_NAME) : line.replace(EXPORT_PREFIX, "");
};

// The generator always names the root type DB and exports every type; only the root is public.
const toEngineDbSource = ({ source }: { source: string }) => source.split("\n").map(privatizeLine).join("\n");

const stopPostgres = await startIntegrationPostgres();

try {
  const source = await withTestDatabase(async ({ db }) => {
    const prepared = await prepareStorage({
      components: [engineTrack],
      db,
      mode: reconcileModes.apply,
      scoping: null
    });

    if (!prepared.ok) {
      throw new Error("Preparing the engine schema failed", { cause: prepared });
    }

    return generate({
      db,
      defaultSchemas: [ENGINE_SCHEMA],
      dialect: new PostgresDialect({
        dateParser: "timestamp",
        defaultSchemas: [ENGINE_SCHEMA],
        numericParser: "number"
      }),
      includePattern: `${ENGINE_SCHEMA}.*`,
      outFile: null,
      typeMapping: { int8: "ColumnType<number, bigint | number | string, bigint | number | string>" },
      typeOnlyImports: true
    });
  });

  writeFileSync(OUTPUT_FILE, toEngineDbSource({ source }));
} finally {
  await stopPostgres();
}
