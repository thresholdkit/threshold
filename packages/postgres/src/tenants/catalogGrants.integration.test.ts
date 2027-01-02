// What a migration stores of a grant, what a catalog read answers from it, and which grants a new version keeps.
import type { TestDatabase } from "@thresholdkit/postgres-testkit";
import type { Nullable } from "@thresholdkit/utilities";

import {
  type ApplyCommand,
  type CommandResult,
  type EngineDB,
  type ReadCommand,
  ENGINE_SCHEMA,
  catalogCommands,
  defineEngine
} from "@thresholdkit/engine";
import { assert, describe, expect } from "vite-plus/test";

import type { createPool } from "../connections/pools";

import { instanceGate } from "../locks/instanceGate";
import { itWithEngine } from "../testing/engineDatabase.testUtils";
import { NO_AGREEMENT, agreeOn } from "./agreeOn.testUtils";
import { createTenantStorage } from "./createTenantStorage";
import { passthroughBinding } from "./storageHooks.testUtils";
import { withHashes } from "./withHashes.testUtils";

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);
// Two parameters each: above the 65,535 that PostgreSQL takes in one statement.
const MANY_OPTIONS = 40_000;

type CatalogGrant = Extract<CommandResult<ReadCommand>, { ok: true }>["catalog"]["grants"][string];

type ApplyOp = ApplyCommand["request"]["files"][number]["ops"][number]["op"];

type CreateGrant = { description?: string; key: string; spec: Extract<ApplyOp, { op: "create" }>["spec"] };

type RenameGrant = { from: string; to: string };

type GrantOp = CreateGrant | RenameGrant;

const toOp = (grant: GrantOp) =>
  "from" in grant
    ? ({ ...grant, definition: "grant", op: "rename" } as const)
    : ({ ...grant, definition: "grant", op: "create" } as const);

const keyOf = (grant: GrantOp) => ("from" in grant ? grant.from : grant.key);

// Rows that no operation writes: a definition outside a version, and options out of order.
type GrantFixture = { key: string; type: EngineDB["grant_defs"]["type"]; options?: string[] };

const engineTables = ({ db }: TestDatabase) => db.withSchema(ENGINE_SCHEMA).withTables<EngineDB>();

const addDefinition = async ({
  database,
  grant: { key, options = [], type }
}: {
  database: TestDatabase;
  grant: GrantFixture;
}) => {
  const db = engineTables(database);
  const def = await db.insertInto("grant_defs").values({ key, type }).returning("id").executeTakeFirstOrThrow();
  const revision = await db
    .insertInto("grant_def_revisions")
    .values({ grant_def_id: def.id, grant_type: type, revision: 1 })
    .returning("id")
    .executeTakeFirstOrThrow();

  for (const value of options) {
    await db.insertInto("grant_def_enum_values").values({ grant_def_revision_id: revision.id, value }).execute();
  }

  return { grant_def_id: def.id, grant_def_revision_id: revision.id };
};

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
    .values({ ...definition, catalog_version: version })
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

// No operation deprecates a grant yet.
const deprecate = ({ database, key }: { database: TestDatabase; key: string }) =>
  engineTables(database)
    .updateTable("catalog_version_grants")
    .set({ deprecated: true })
    .where("grant_def_id", "in", (eb) => eb.selectFrom("grant_defs").select("id").where("key", "=", key))
    .execute();

const readDescriptions = (database: TestDatabase) =>
  engineTables(database)
    .selectFrom("grant_def_revisions")
    .innerJoin("grant_defs", "grant_defs.id", "grant_def_revisions.grant_def_id")
    .select(["grant_defs.key", "description"])
    .orderBy("grant_defs.key")
    .execute();

const countRows = async (database: TestDatabase) => {
  const db = engineTables(database);
  const [definitions, options, revisions] = await Promise.all([
    db.selectFrom("grant_defs").select("id").execute(),
    db.selectFrom("grant_def_enum_values").select("id").execute(),
    db.selectFrom("grant_def_revisions").select("id").execute()
  ]);

  return { definitions: definitions.length, options: options.length, revisions: revisions.length };
};

const createRuntime = (pool: ReturnType<typeof createPool>) => {
  const storage = createTenantStorage({ binding: passthroughBinding, pool, schema: ENGINE_SCHEMA });
  const { engine, issue } = defineEngine({ instanceGate, storage });
  const caller = { actor: "actor", requestId: "request", tenant: null };

  // Applies one migration for each list of grants after the head, and returns what the apply answered.
  const apply = async ({
    dryRun = false,
    head,
    migrations = [[]]
  }: {
    dryRun?: boolean;
    head: Nullable<number>;
    migrations?: GrantOp[][];
  }) => {
    const files = await Promise.all(
      migrations.map(async (grants, index) => ({
        checksum: CHECKSUM,
        migration: `after-${(head ?? 0) + index}`,
        ops: await withHashes(
          grants.map((grant, position) => ({
            id: position + 1,
            op: toOp(grant),
            path: `grant:${keyOf(grant)}`
          }))
        )
      }))
    );
    const run = (request: ApplyCommand["request"]) =>
      engine.apply({
        call: issue({ ...caller, command: { request, type: catalogCommands.apply } satisfies ApplyCommand }),
        guard: { recheck: async () => true },
        signal: new AbortController().signal
      });
    const collect = async (request: ApplyCommand["request"]) => {
      const messages = [];

      for await (const message of run(request)) {
        messages.push(message);
      }

      return messages;
    };

    if (dryRun) {
      return collect({ dryRun, expectedHeadVersion: head, files });
    }

    const [file] = files;

    assert(file);

    const request = { dryRun, expectedHeadVersion: head, files: [{ ...file, agreement: NO_AGREEMENT }] } as const;
    const { agreed, checked } = await agreeOn({
      request: { ...request, files: [...request.files] },
      run
    });

    // A file that the dry run refuses is not executed.
    return agreed === null ? checked : collect(agreed);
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

const LONGEST_DESCRIPTION = 200;

const sso = { key: "sso", spec: { type: "boolean" } } satisfies CreateGrant;
const historyDays = { key: "history-days", spec: { type: "number", valueType: "integer" } } satisfies CreateGrant;
const emptyCatalog = { grants: {}, limits: {}, namespaces: {}, plans: {} };

describe("creating grants in Postgres", () => {
  itWithRuntime.for<{ expected: CatalogGrant; grant: CreateGrant; what: string }>([
    { expected: { type: "boolean" }, grant: sso, what: "a boolean grant" },
    {
      expected: { max: 90, min: 1, type: "number", valueType: "integer" },
      grant: { key: "history-days", spec: { max: 90, min: 1, type: "number", valueType: "integer" } },
      what: "an integer grant"
    },
    {
      expected: { max: 1, min: 0, type: "number", valueType: "decimal" },
      grant: { key: "sample-rate", spec: { max: 1, min: 0, type: "number", valueType: "decimal" } },
      what: "a decimal grant"
    },
    {
      expected: { max: 9_007_199_254_740_991, min: -9_007_199_254_740_991, type: "number", valueType: "integer" },
      grant: {
        key: "history-days",
        spec: {
          max: Number.MAX_SAFE_INTEGER,
          min: -Number.MAX_SAFE_INTEGER,
          type: "number",
          valueType: "integer"
        }
      },
      what: "the widest integer bounds"
    },
    {
      expected: { max: 70_368_744_177_663.99, min: -12.75, type: "number", valueType: "decimal" },
      grant: {
        key: "sample-rate",
        spec: { max: 70_368_744_177_663.99, min: -12.75, type: "number", valueType: "decimal" }
      },
      what: "two-decimal bounds"
    },
    {
      expected: { max: 30, min: null, type: "number", valueType: "integer" },
      grant: { key: "history-days", spec: { max: 30, type: "number", valueType: "integer" } },
      what: "an unset integer minimum"
    },
    {
      expected: { max: null, min: 0.5, type: "number", valueType: "decimal" },
      grant: { key: "sample-rate", spec: { min: 0.5, type: "number", valueType: "decimal" } },
      what: "an unset decimal maximum"
    },
    {
      expected: { max: null, min: null, type: "number", valueType: "integer" },
      grant: historyDays,
      what: "a number grant without bounds"
    },
    {
      expected: { options: ["email", "phone"], type: "enum" },
      grant: { key: "support-tier", spec: { options: ["phone", "email"], type: "enum" } },
      what: "an enum grant"
    },
    {
      expected: { options: ["large", "small"], type: "enumSet" },
      grant: { key: "models", spec: { options: ["small", "large"], type: "enumSet" } },
      what: "an enum set grant"
    }
  ])("creates $what and reads it back", async ({ expected, grant }, { runtime }) => {
    const messages = await runtime.apply({ head: null, migrations: [[grant]] });

    expect(messages.map(({ type }) => type)).toStrictEqual(["ready", "result", "done"]);
    expect(await runtime.readGrants(1)).toStrictEqual({ [grant.key]: expected });
  });

  itWithRuntime("stores a grant named constructor", async ({ runtime }) => {
    await runtime.apply({ head: null, migrations: [[{ key: "constructor", spec: { type: "boolean" } }]] });

    expect(Object.entries(await runtime.readGrants(1))).toStrictEqual([["constructor", { type: "boolean" }]]);
  });

  itWithRuntime("creates a grant with more options than one statement holds", async ({ runtime }) => {
    const options = Array.from({ length: MANY_OPTIONS }, (_unused, index) => `o${index}`);

    await runtime.apply({ head: null, migrations: [[{ key: "models", spec: { options, type: "enumSet" } }]] });

    const grants = await runtime.readGrants(1);

    expect(grants).toMatchObject({ models: { options: { length: 40_000 }, type: "enumSet" } });
  });

  itWithRuntime("stores the description, and an empty one without it", async ({ database, runtime }) => {
    await runtime.apply({ head: null, migrations: [[{ ...sso, description: "Single sign-on" }, historyDays]] });

    expect(await readDescriptions(database)).toStrictEqual([
      { description: "", key: "history-days" },
      { description: "Single sign-on", key: "sso" }
    ]);
  });

  itWithRuntime("stores a description of 200 emoji", async ({ database, runtime }) => {
    const description = "🔑".repeat(LONGEST_DESCRIPTION);

    await runtime.apply({ head: null, migrations: [[{ ...sso, description }]] });

    expect(await readDescriptions(database)).toStrictEqual([{ description, key: "sso" }]);
  });

  itWithRuntime("a dry run stores nothing", async ({ database, runtime }) => {
    const models = { key: "models", spec: { options: ["large"], type: "enumSet" } } satisfies CreateGrant;

    const messages = await runtime.apply({ dryRun: true, head: null, migrations: [[models]] });

    expect(messages.at(-1)).toMatchObject({ after: 1, type: "done" });
    expect(await countRows(database)).toStrictEqual({ definitions: 0, options: 0, revisions: 0 });
    expect(await readManifest(database)).toStrictEqual([]);
  });

  itWithRuntime("a refusal in the second operation stores neither", async ({ database, runtime }) => {
    const messages = await runtime.apply({
      head: null,
      migrations: [[sso, { key: "models", spec: { options: [], type: "enumSet" } }]]
    });

    expect(messages.at(-1)).toMatchObject({ code: "invalid_configuration", id: 2, type: "error" });
    expect(await countRows(database)).toStrictEqual({ definitions: 0, options: 0, revisions: 0 });
    expect(await runtime.read(null)).toStrictEqual({ catalog: { ...emptyCatalog, version: null }, ok: true });
  });

  itWithRuntime("refuses a second migration that creates an existing key", async ({ database, runtime }) => {
    await runtime.apply({ head: null, migrations: [[sso]] });

    const messages = await runtime.apply({ head: 1, migrations: [[{ ...historyDays, key: "sso" }]] });

    expect(messages.at(-1)).toStrictEqual({
      code: "already_exists",
      detail: '"sso" already exists as a grant',
      id: 1,
      path: [{ key: "sso", kind: "grant" }],
      type: "error"
    });
    expect(await countRows(database)).toStrictEqual({ definitions: 1, options: 0, revisions: 1 });
  });

  itWithRuntime("a dry run shows a later file the grants of the earlier one", async ({ runtime }) => {
    const messages = await runtime.apply({ dryRun: true, head: null, migrations: [[sso], [sso]] });

    expect(messages.map(({ type }) => type)).toStrictEqual(["ready", "result", "done", "ready", "error"]);
    expect(messages.at(-1)).toMatchObject({ code: "already_exists" });
  });

  // The engine is called without the request schema, which refuses a zero character, so one reaches the database.
  itWithRuntime("refuses a value that the database cannot hold", async ({ database, runtime }) => {
    const messages = await runtime.apply({ head: null, migrations: [[{ ...sso, description: "a\u0000b" }]] });

    expect(messages.at(-1)).toStrictEqual({
      code: "invalid_configuration",
      detail: "The database refuses a value of the migration",
      id: 1,
      type: "error"
    });
    expect(await countRows(database)).toStrictEqual({ definitions: 0, options: 0, revisions: 0 });
  });
});

describe("reading the grants of a catalog version from Postgres", () => {
  // A migration stores options sorted, so the rows are put in directly.
  itWithRuntime("reads options in code unit order", async ({ database, runtime }) => {
    await runtime.apply({ head: null });
    await addGrant({ database, grant: { key: "models", options: ["b", "A", "a", "B"], type: "enumSet" }, version: 1 });

    expect(await runtime.readGrants(1)).toStrictEqual({
      models: { options: ["A", "B", "a", "b"], type: "enumSet" }
    });
  });

  itWithRuntime("a new version keeps the grants of the one before", async ({ database, runtime }) => {
    await runtime.apply({ head: null, migrations: [[sso, historyDays]] });
    await deprecate({ database, key: "history-days" });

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

  itWithRuntime("reads an older version without later grants", async ({ runtime }) => {
    await runtime.apply({ head: null, migrations: [[sso]] });
    await runtime.apply({ head: 1, migrations: [[historyDays]] });

    expect(await runtime.readGrants(1)).toStrictEqual({ sso: { type: "boolean" } });
  });

  itWithRuntime("a dry run keeps no carried grants", async ({ database, runtime }) => {
    await runtime.apply({ head: null, migrations: [[sso]] });

    const messages = await runtime.apply({ dryRun: true, head: 1 });

    expect(messages.at(-1)).toMatchObject({ after: 2, type: "done" });
    expect(await readManifest(database)).toStrictEqual([{ catalogVersion: 1, deprecated: false, key: "sso" }]);
  });

  itWithRuntime("a catalog without a version reads empty", async ({ database, runtime }) => {
    await addDefinition({ database, grant: { key: "sso", type: "boolean" } });

    expect(await runtime.read(null)).toStrictEqual({ catalog: { ...emptyCatalog, version: null }, ok: true });
  });
});

const readDefinitions = (database: TestDatabase) =>
  engineTables(database).selectFrom("grant_defs").select(["id", "key"]).orderBy("key").execute();

// Four versions: a create, a rename, a create of the freed name, and a rename of that grant.
const CURRENT_VERSION = 4;

describe("renaming grants in Postgres", () => {
  itWithRuntime("keeps the definition and its id under the new key", async ({ database, runtime }) => {
    await runtime.apply({ head: null, migrations: [[sso]] });
    const [before] = await readDefinitions(database);

    await runtime.apply({ head: 1, migrations: [[{ from: "sso", to: "single-sign-on" }]] });

    expect(await readDefinitions(database)).toStrictEqual([{ id: before?.id, key: "single-sign-on" }]);
    expect(await runtime.readGrants(2)).toStrictEqual({ "single-sign-on": { type: "boolean" } });
  });

  itWithRuntime("answers unknown_reference for a key that no grant holds", async ({ database, runtime }) => {
    await runtime.apply({ head: null, migrations: [[sso]] });

    const messages = await runtime.apply({ head: 1, migrations: [[{ from: "missing", to: "other" }]] });

    expect(messages.at(-1)).toStrictEqual({
      code: "unknown_reference",
      detail: '"missing" is not a grant of this version',
      id: 1,
      path: [{ key: "missing", kind: "grant" }],
      type: "error"
    });
    expect(await readDefinitions(database)).toStrictEqual([expect.objectContaining({ key: "sso" })]);
  });

  itWithRuntime("answers already_exists for a key that another grant holds", async ({ runtime }) => {
    await runtime.apply({ head: null, migrations: [[sso, historyDays]] });

    const messages = await runtime.apply({ head: 1, migrations: [[{ from: "sso", to: "history-days" }]] });

    expect(messages.at(-1)).toStrictEqual({
      code: "already_exists",
      detail: '"history-days" already exists as a grant',
      id: 1,
      path: [{ key: "history-days", kind: "grant" }],
      type: "error"
    });
  });

  itWithRuntime("frees a name for a create, and a later rename touches only the current grant", async ({ runtime }) => {
    await runtime.apply({ head: null, migrations: [[sso]] });
    await runtime.apply({ head: 1, migrations: [[{ from: "sso", to: "sso-old" }]] });
    await runtime.apply({ head: 2, migrations: [[{ ...historyDays, key: "sso" }]] });

    const messages = await runtime.apply({
      head: 3,
      migrations: [[{ from: "sso", to: "sso-current" }]]
    });

    expect(messages.at(-1)).toMatchObject({ type: "done" });
    expect(await runtime.readGrants(CURRENT_VERSION)).toStrictEqual({
      "sso-current": { max: null, min: null, type: "number", valueType: "integer" },
      "sso-old": { type: "boolean" }
    });
  });

  itWithRuntime(
    "keeps the key of a grant outside the version when a current grant of that name is renamed",
    async ({ database, runtime }) => {
      await runtime.apply({ head: null, migrations: [[sso]] });
      await addDefinition({ database, grant: { key: "sso", type: "boolean" } });

      await runtime.apply({ head: 1, migrations: [[{ from: "sso", to: "single-sign-on" }]] });

      expect(await readDefinitions(database)).toStrictEqual([
        expect.objectContaining({ key: "single-sign-on" }),
        expect.objectContaining({ key: "sso" })
      ]);
      expect(await runtime.readGrants(2)).toStrictEqual({ "single-sign-on": { type: "boolean" } });
    }
  );

  itWithRuntime("shows the new key in older versions too", async ({ runtime }) => {
    await runtime.apply({ head: null, migrations: [[sso]] });
    await runtime.apply({ head: 1, migrations: [[{ from: "sso", to: "single-sign-on" }]] });

    expect(await runtime.readGrants(1)).toStrictEqual({ "single-sign-on": { type: "boolean" } });
  });

  itWithRuntime("creates and renames in one file", async ({ runtime }) => {
    const messages = await runtime.apply({
      head: null,
      migrations: [[sso, { from: "sso", to: "single-sign-on" }]]
    });

    expect(messages.map(({ type }) => type)).toStrictEqual(["ready", "result", "result", "done"]);
    expect(await runtime.readGrants(1)).toStrictEqual({ "single-sign-on": { type: "boolean" } });
  });

  itWithRuntime("chains renames from a to b to c in one file", async ({ runtime }) => {
    await runtime.apply({
      head: null,
      migrations: [[sso, { from: "sso", to: "b-key" }, { from: "b-key", to: "c-key" }]]
    });

    expect(await runtime.readGrants(1)).toStrictEqual({ "c-key": { type: "boolean" } });
  });

  itWithRuntime("swaps two names through a third in one file", async ({ runtime }) => {
    await runtime.apply({ head: null, migrations: [[sso, historyDays]] });

    await runtime.apply({
      head: 1,
      migrations: [
        [
          { from: "sso", to: "third" },
          { from: "history-days", to: "sso" },
          { from: "third", to: "history-days" }
        ]
      ]
    });

    expect(await runtime.readGrants(2)).toStrictEqual({
      "history-days": { type: "boolean" },
      sso: { max: null, min: null, type: "number", valueType: "integer" }
    });
  });

  itWithRuntime("a dry run renames nothing", async ({ database, runtime }) => {
    await runtime.apply({ head: null, migrations: [[sso]] });

    const messages = await runtime.apply({
      dryRun: true,
      head: 1,
      migrations: [[{ from: "sso", to: "single-sign-on" }]]
    });

    expect(messages.at(-1)).toMatchObject({ after: 2, type: "done" });
    expect(await readDefinitions(database)).toStrictEqual([expect.objectContaining({ key: "sso" })]);
    expect(await runtime.readGrants(1)).toStrictEqual({ sso: { type: "boolean" } });
  });

  itWithRuntime("a refusal after a rename leaves the old key", async ({ database, runtime }) => {
    await runtime.apply({ head: null, migrations: [[sso]] });

    const messages = await runtime.apply({
      head: 1,
      migrations: [
        [
          { from: "sso", to: "single-sign-on" },
          { from: "missing", to: "other" }
        ]
      ]
    });

    expect(messages.at(-1)).toMatchObject({ code: "unknown_reference", id: 2, type: "error" });
    expect(await readDefinitions(database)).toStrictEqual([expect.objectContaining({ key: "sso" })]);
    expect(await runtime.read(null)).toMatchObject({ catalog: { grants: { sso: { type: "boolean" } }, version: 1 } });
  });
});
