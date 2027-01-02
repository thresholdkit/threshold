// What a catalog read answers from the stored grants of a version, and which of them a new version keeps.
import type { TestDatabase } from "@thresholdkit/postgres-testkit";
import type { Nullable } from "@thresholdkit/utilities";
import type { Insertable } from "kysely";

import {
  type ApplyCommand,
  type CommandResult,
  type EngineDB,
  type ReadCommand,
  ENGINE_SCHEMA,
  catalogCommands,
  defineEngine
} from "@thresholdkit/engine";
import { describe, expect } from "vite-plus/test";

import type { createPool } from "../connections/pools";

import { instanceGate } from "../locks/instanceGate";
import { itWithEngine } from "../testing/engineDatabase.testUtils";
import { createTenantStorage } from "./createTenantStorage";
import { passthroughBinding } from "./storageHooks.testUtils";

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);

type CatalogGrant = Extract<CommandResult<ReadCommand>, { ok: true }>["catalog"]["grants"][string];

type GrantFixture = {
  key: string;
  type: EngineDB["grant_defs"]["type"];
  bounds?: Pick<
    Insertable<EngineDB["grant_def_revisions"]>,
    "number_decimal_max" | "number_decimal_min" | "number_integer_max" | "number_integer_min"
  >;
  deprecated?: boolean;
  options?: string[];
};

const engineTables = ({ db }: TestDatabase) => db.withSchema(ENGINE_SCHEMA).withTables<EngineDB>();

const addDefinition = async ({
  database,
  grant: { bounds, key, options = [], type }
}: {
  database: TestDatabase;
  grant: GrantFixture;
}) => {
  const db = engineTables(database);
  const def = await db.insertInto("grant_defs").values({ key, type }).returning("id").executeTakeFirstOrThrow();
  const revision = await db
    .insertInto("grant_def_revisions")
    .values({ ...bounds, grant_def_id: def.id, grant_type: type, revision: 1 })
    .returning("id")
    .executeTakeFirstOrThrow();

  for (const value of options) {
    await db.insertInto("grant_def_enum_values").values({ grant_def_revision_id: revision.id, value }).execute();
  }

  return { grant_def_id: def.id, grant_def_revision_id: revision.id };
};

// No migration operation writes a grant yet, so the rows are put into an applied version.
const addGrant = async ({
  database,
  grant,
  version
}: {
  database: TestDatabase;
  grant: GrantFixture;
  version: number;
}) => {
  const definition = await addDefinition({ database, grant });

  await engineTables(database)
    .insertInto("catalog_version_grants")
    .values({ ...definition, catalog_version: version, deprecated: grant.deprecated })
    .execute();
};

const readManifest = (database: TestDatabase) =>
  engineTables(database)
    .selectFrom("catalog_version_grants")
    .innerJoin("grant_defs", "grant_defs.id", "catalog_version_grants.grant_def_id")
    .select(["catalog_version as catalogVersion", "grant_defs.key", "deprecated"])
    .orderBy("catalog_version")
    .orderBy("grant_defs.key")
    .execute();

const createRuntime = (pool: ReturnType<typeof createPool>) => {
  const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: ENGINE_SCHEMA });
  const { engine, issue } = defineEngine({ instanceGate, storage });
  const caller = { actor: "actor", requestId: "request", tenant: null };

  // Applies the migration after the head, and returns what the apply answered.
  const apply = async ({ dryRun = false, head }: { dryRun?: boolean; head: Nullable<number> }) => {
    const file = {
      checksum: CHECKSUM,
      migration: `after-${head ?? 0}`,
      ops: [{ id: 1, op: { definition: "namespace", op: "create" }, path: "items/alpha" }]
    } satisfies ApplyCommand["request"]["files"][number];
    const request = { dryRun, expectedHeadVersion: head, files: [file] } satisfies ApplyCommand["request"];
    const messages = [];

    for await (const message of engine.apply({
      call: issue({ ...caller, command: { request, type: catalogCommands.apply } satisfies ApplyCommand }),
      guard: { recheck: async () => true },
      signal: new AbortController().signal
    })) {
      messages.push(message);
    }

    return messages;
  };
  const read = (version: Nullable<number>) =>
    engine.run(issue({ ...caller, command: { type: catalogCommands.read, version } }));
  const readGrants = async (version: Nullable<number>) => {
    const result = await read(version);

    return result.ok ? result.catalog.grants : {};
  };

  return { apply, read, readGrants };
};

const itWithRuntime = itWithEngine.extend<{ runtime: ReturnType<typeof createRuntime> }>({
  runtime: async ({ pool }, use) => use(createRuntime(pool))
});

const sso = { key: "sso", type: "boolean" } satisfies GrantFixture;
const historyDays = { key: "history-days", type: "integer" } satisfies GrantFixture;

describe("reading the grants of a catalog version from Postgres", () => {
  itWithRuntime.for<{ expected: CatalogGrant; grant: GrantFixture }>([
    { expected: { type: "boolean" }, grant: sso },
    {
      expected: { max: 90, min: 1, type: "number", valueType: "integer" },
      grant: { ...historyDays, bounds: { number_integer_max: 90, number_integer_min: 1 } }
    },
    {
      expected: { max: 1, min: 0, type: "number", valueType: "decimal" },
      grant: { bounds: { number_decimal_max: 1, number_decimal_min: 0 }, key: "sample-rate", type: "decimal" }
    },
    {
      expected: { options: ["email", "phone"], type: "enum" },
      grant: { key: "support-tier", options: ["email", "phone"], type: "enum" }
    },
    {
      expected: { options: ["large", "small"], type: "enumSet" },
      grant: { key: "models", options: ["large", "small"], type: "enumSet" }
    }
  ])("reads a $grant.type grant", async ({ expected, grant }, { database, runtime }) => {
    await runtime.apply({ head: null });
    await addGrant({ database, grant, version: 1 });

    expect(await runtime.readGrants(1)).toStrictEqual({ [grant.key]: expected });
  });

  itWithRuntime("reads options in code unit order", async ({ database, runtime }) => {
    await runtime.apply({ head: null });
    await addGrant({ database, grant: { key: "models", options: ["b", "A", "a", "B"], type: "enumSet" }, version: 1 });

    expect(await runtime.readGrants(1)).toStrictEqual({
      models: { options: ["A", "B", "a", "b"], type: "enumSet" }
    });
  });

  itWithRuntime.for<{ bounds: string; expected: CatalogGrant; grant: GrantFixture }>([
    {
      bounds: "the widest integer bounds",
      expected: {
        max: 9_007_199_254_740_991,
        min: -9_007_199_254_740_991,
        type: "number",
        valueType: "integer"
      },
      grant: {
        ...historyDays,
        bounds: { number_integer_max: Number.MAX_SAFE_INTEGER, number_integer_min: -Number.MAX_SAFE_INTEGER }
      }
    },
    {
      bounds: "two-decimal bounds",
      expected: { max: 0.25, min: -12.75, type: "number", valueType: "decimal" },
      grant: {
        bounds: { number_decimal_max: "0.25", number_decimal_min: "-12.75" },
        key: "sample-rate",
        type: "decimal"
      }
    },
    {
      bounds: "an unset integer minimum",
      expected: { max: 30, min: null, type: "number", valueType: "integer" },
      grant: { ...historyDays, bounds: { number_integer_max: 30 } }
    },
    {
      bounds: "an unset decimal maximum",
      expected: { max: null, min: 0.5, type: "number", valueType: "decimal" },
      grant: { bounds: { number_decimal_min: "0.5" }, key: "sample-rate", type: "decimal" }
    }
  ])("reads $bounds exactly", async ({ expected, grant }, { database, runtime }) => {
    await runtime.apply({ head: null });
    await addGrant({ database, grant, version: 1 });

    expect(await runtime.readGrants(1)).toStrictEqual({ [grant.key]: expected });
  });

  itWithRuntime("reads a grant named constructor", async ({ database, runtime }) => {
    await runtime.apply({ head: null });
    await addGrant({ database, grant: { key: "constructor", type: "boolean" }, version: 1 });

    expect(Object.entries(await runtime.readGrants(1))).toStrictEqual([["constructor", { type: "boolean" }]]);
  });

  itWithRuntime("a new version keeps the grants of the one before", async ({ database, runtime }) => {
    await runtime.apply({ head: null });
    await addGrant({ database, grant: sso, version: 1 });
    await addGrant({ database, grant: { ...historyDays, deprecated: true }, version: 1 });

    await runtime.apply({ head: 1 });

    expect(await runtime.read(null)).toMatchObject({
      catalog: {
        grants: { "history-days": { type: "number" }, sso: { type: "boolean" } },
        version: 2
      }
    });
    expect(await readManifest(database)).toStrictEqual([
      { catalogVersion: 1, deprecated: true, key: "history-days" },
      { catalogVersion: 1, deprecated: false, key: "sso" },
      { catalogVersion: 2, deprecated: true, key: "history-days" },
      { catalogVersion: 2, deprecated: false, key: "sso" }
    ]);
  });

  itWithRuntime("reads an older version without later grants", async ({ database, runtime }) => {
    await runtime.apply({ head: null });
    await addGrant({ database, grant: sso, version: 1 });
    await runtime.apply({ head: 1 });
    await addGrant({ database, grant: historyDays, version: 2 });

    expect(await runtime.readGrants(1)).toStrictEqual({ sso: { type: "boolean" } });
  });

  itWithRuntime("a dry run keeps no carried grants", async ({ database, runtime }) => {
    await runtime.apply({ head: null });
    await addGrant({ database, grant: sso, version: 1 });

    const messages = await runtime.apply({ dryRun: true, head: 1 });

    expect(messages.at(-1)).toMatchObject({ after: 2, type: "done" });
    expect(await readManifest(database)).toStrictEqual([{ catalogVersion: 1, deprecated: false, key: "sso" }]);
  });

  itWithRuntime("a catalog without a version reads empty", async ({ database, runtime }) => {
    await addDefinition({ database, grant: sso });

    expect(await runtime.read(null)).toStrictEqual({
      catalog: { grants: {}, limits: {}, namespaces: {}, plans: {}, version: null },
      ok: true
    });
  });
});
