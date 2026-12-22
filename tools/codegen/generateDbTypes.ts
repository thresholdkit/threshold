import { engineTrack } from "@thresholdkit/engine";
import { gatewayTrack } from "@thresholdkit/gateway";
import { prepareStorage, reconcileModes } from "@thresholdkit/postgres";
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { generate, PostgresDialect } from "kysely-codegen";
import { writeFileSync } from "node:fs";

import startIntegrationPostgres from "../postgresContainer.testUtils";

const targets = [
  { file: "packages/engine/src/database/engineDb.ts", rootName: "EngineDB", track: engineTrack },
  { file: "packages/gateway/src/database/gatewayDb.ts", rootName: "GatewayDB", track: gatewayTrack }
];
const REPOSITORY_ROOT = new URL("../../", import.meta.url);
const GENERATED_ROOT_NAME = "DB";
const EXPORTED_DECLARATION = /^export (?:type|interface|enum) (?<name>\w+)/;
const EXPORT_PREFIX = "export ";

// The generator always names the root type DB and exports every type; only the root is public.
const toSource = ({ rootName, source }: { rootName: string; source: string }) =>
  source
    .split("\n")
    .map((line) => {
      const name = EXPORTED_DECLARATION.exec(line)?.groups?.name;

      if (name === undefined) {
        return line;
      }

      return name === GENERATED_ROOT_NAME
        ? line.replace(GENERATED_ROOT_NAME, rootName)
        : line.replace(EXPORT_PREFIX, "");
    })
    .join("\n");

const stopPostgres = await startIntegrationPostgres();

try {
  await withTestDatabase(async ({ db }) => {
    const components = targets.map(({ track }) => track);
    const prepared = await prepareStorage({ components, db, mode: reconcileModes.apply, scoping: null });

    if (!prepared.ok) {
      throw new Error("Preparing the schemas failed", { cause: prepared });
    }

    for (const { file, rootName, track } of targets) {
      const defaultSchemas = [track.schema];
      const source = await generate({
        db,
        defaultSchemas,
        dialect: new PostgresDialect({
          dateParser: "timestamp",
          defaultSchemas,
          numericParser: "number"
        }),
        includePattern: `${track.schema}.*`,
        outFile: null,
        typeMapping: { int8: "ColumnType<number, bigint | number | string, bigint | number | string>" },
        typeOnlyImports: true
      });

      writeFileSync(new URL(file, REPOSITORY_ROOT), toSource({ rootName, source }));
    }
  });
} finally {
  await stopPostgres();
}
