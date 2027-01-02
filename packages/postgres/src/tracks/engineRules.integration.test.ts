// Only a server shows how Postgres enforces the catalog's rules, including how a check evaluates NULL: a check that
// yields NULL accepts the row.
import { type EngineDB } from "@thresholdkit/engine";
import { type Insertable } from "kysely";
import { describe, expect } from "vite-plus/test";

import { itWithEngine } from "../testing/engineDatabase.testUtils";
import {
  type Engine,
  type GrantType,
  type ValueCase,
  createEntitlement,
  createPlanRevision,
  createValueSetup,
  engineOf,
  insertValue
} from "./engineRules.testUtils";

const CHECKSUM_LENGTH = 64;
const CHECKSUM = "a".repeat(CHECKSUM_LENGTH);
const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const CHECK_VIOLATION = "23514";
const GRANT_NUMBER_FIELDS_CHECK = "grant_def_revisions_number_fields_check";
const GRANT_REVISION_KIND_FK = "grant_def_revisions_grant_def_fk";
const GRANT_KIND_CHECK = "grant_rule_values_kind_check";
const GRANT_INTEGER_RANGE_CHECK = "grant_rule_values_integer_safe_range_check";
const GRANT_PLAN_FK = "grant_rule_values_plan_grant_fk";
const GRANT_DECIMAL_FINITE_CHECK = "grant_rule_values_decimal_finite_check";
const GRANT_ENUM_SELECTION_TYPE_CHECK = "grant_rule_enum_selections_type_check";
const GRANT_REVISION_RANGE_CHECK = "grant_def_revisions_number_range_check";
const CUSTOM_MINUTES = 30;
const ABOVE_MAXIMUM_MINUTES = 565_921;

type GrantRevisionValues = Omit<Insertable<EngineDB["grant_def_revisions"]>, "grant_def_id" | "revision">;
type RevisionCase = { definitionType: GrantType; values: GrantRevisionValues };
type LayerValues = Pick<Insertable<EngineDB["pool_layers"]>, "custom_minutes" | "ordinal" | "period" | "window_kind">;

const revisionAccepted = [
  { definitionType: "boolean", values: { grant_type: "boolean" } },
  { definitionType: "enum", values: { grant_type: "enum" } },
  { definitionType: "integer", values: { grant_type: "integer", number_integer_max: 5, number_integer_min: 1 } },
  { definitionType: "decimal", values: { grant_type: "decimal", number_decimal_max: 2.5, number_decimal_min: 1.5 } }
] as const satisfies ReadonlyArray<RevisionCase>;

const revisionRefused = [
  {
    constraint: GRANT_NUMBER_FIELDS_CHECK,
    definitionType: "boolean",
    fault: "with an integer bound",
    values: { grant_type: "boolean", number_integer_min: 1 }
  },
  {
    constraint: GRANT_NUMBER_FIELDS_CHECK,
    definitionType: "integer",
    fault: "with decimal bounds",
    values: { grant_type: "integer", number_decimal_min: 1.5 }
  },
  {
    constraint: GRANT_NUMBER_FIELDS_CHECK,
    definitionType: "decimal",
    fault: "with integer bounds",
    values: { grant_type: "decimal", number_integer_max: 2, number_integer_min: 1 }
  },
  {
    constraint: GRANT_NUMBER_FIELDS_CHECK,
    definitionType: "integer",
    fault: "whose minimum is above its maximum",
    values: { grant_type: "integer", number_integer_max: 1, number_integer_min: 2 }
  },
  {
    constraint: GRANT_REVISION_KIND_FK,
    definitionType: "decimal",
    fault: "of the integer kind",
    values: { grant_type: "integer", number_integer_min: 1 }
  },
  {
    constraint: GRANT_NUMBER_FIELDS_CHECK,
    definitionType: "enum",
    fault: "with an integer bound",
    values: { grant_type: "enum", number_integer_min: 1 }
  },
  {
    constraint: GRANT_NUMBER_FIELDS_CHECK,
    definitionType: "enumSet",
    fault: "with a decimal bound",
    values: { grant_type: "enumSet", number_decimal_max: 2.5 }
  },
  {
    constraint: GRANT_REVISION_RANGE_CHECK,
    definitionType: "decimal",
    fault: "whose bound is not a number",
    values: { grant_type: "decimal", number_decimal_min: "NaN" }
  }
] as const satisfies ReadonlyArray<RevisionCase & { constraint: string; fault: string }>;

const valueAccepted = [
  { definitionType: "boolean", grantType: "boolean", scalars: { boolean_value: true } },
  { definitionType: "integer", grantType: "integer", scalars: { number_integer_value: 5 } },
  { definitionType: "decimal", grantType: "decimal", scalars: { number_decimal_value: 1.5 } },
  { definitionType: "enum", grantType: "enum", withOption: true }
] as const satisfies ReadonlyArray<ValueCase>;

const valueRefused = [
  { constraint: GRANT_KIND_CHECK, definitionType: "boolean", fault: "with no value", grantType: "boolean" },
  {
    constraint: GRANT_KIND_CHECK,
    definitionType: "integer",
    fault: "with a decimal value",
    grantType: "integer",
    scalars: { number_decimal_value: 1.5 }
  },
  {
    constraint: GRANT_KIND_CHECK,
    definitionType: "decimal",
    fault: "with an integer value",
    grantType: "decimal",
    scalars: { number_integer_value: 2 }
  },
  { constraint: GRANT_KIND_CHECK, definitionType: "enum", fault: "with no option", grantType: "enum" },
  {
    constraint: GRANT_DECIMAL_FINITE_CHECK,
    definitionType: "decimal",
    fault: "that is not finite",
    grantType: "decimal",
    scalars: { number_decimal_value: "NaN" }
  },
  {
    constraint: GRANT_KIND_CHECK,
    definitionType: "enumSet",
    fault: "with an option",
    grantType: "enumSet",
    withOption: true
  },
  {
    constraint: GRANT_PLAN_FK,
    definitionType: "integer",
    fault: "of the decimal kind",
    grantType: "decimal",
    scalars: { number_decimal_value: 1.5 }
  },
  {
    constraint: GRANT_INTEGER_RANGE_CHECK,
    definitionType: "integer",
    fault: "above the largest safe integer",
    grantType: "integer",
    scalars: { number_integer_value: "9007199254740992" }
  }
] as const satisfies ReadonlyArray<ValueCase & { constraint: string; fault: string }>;

const layer = (values: Partial<LayerValues> & Pick<LayerValues, "window_kind">): LayerValues => ({
  custom_minutes: null,
  ordinal: 1,
  period: null,
  ...values
});

const layerCases = [
  { check: null, name: "a cycle", values: layer({ window_kind: "cycle" }) },
  {
    check: null,
    name: "custom calendar minutes",
    values: layer({ custom_minutes: CUSTOM_MINUTES, period: "custom", window_kind: "calendar" })
  },
  { check: null, name: "a calendar day", values: layer({ period: "daily", window_kind: "calendar" }) },
  { check: null, name: "a calendar month", values: layer({ period: "monthly", window_kind: "calendar" }) },
  {
    check: "custom_minutes_check",
    name: "a cycle with minutes",
    values: layer({ custom_minutes: CUSTOM_MINUTES, window_kind: "cycle" })
  },
  {
    check: "custom_minutes_check",
    name: "a custom period without minutes",
    values: layer({ period: "custom", window_kind: "calendar" })
  },
  {
    check: "custom_minutes_check",
    name: "a custom period of no minutes",
    values: layer({ custom_minutes: 0, period: "custom", window_kind: "calendar" })
  },
  {
    check: "custom_minutes_check",
    name: "a custom period above the longest",
    values: layer({ custom_minutes: ABOVE_MAXIMUM_MINUTES, period: "custom", window_kind: "calendar" })
  },
  {
    check: "custom_minutes_check",
    name: "a day with minutes",
    values: layer({ custom_minutes: CUSTOM_MINUTES, period: "daily", window_kind: "calendar" })
  },
  { check: "period_check", name: "a rolling month", values: layer({ period: "monthly", window_kind: "rolling" }) },
  { check: "period_check", name: "a window without a period", values: layer({ window_kind: "rolling" }) },
  { check: "cycle_first_check", name: "a second cycle layer", values: layer({ ordinal: 2, window_kind: "cycle" }) }
] as const;

const layerTables = [
  {
    insert: async ({ engine, values }: { engine: Engine; values: LayerValues }) => {
      const { entitlementId, limitRevisionId } = await createEntitlement({ engine });

      await engine
        .insertInto("limit_individual_layers")
        .values({
          ...values,
          entitlement_id: entitlementId,
          layer_key: "layer",
          limit_def_revision_id: limitRevisionId
        })
        .execute();
    },
    table: "limit_individual_layers"
  },
  {
    insert: async ({ engine, values }: { engine: Engine; values: LayerValues }) => {
      const pool = await createPoolRow({ engine });

      await engine
        .insertInto("pool_layers")
        .values({ ...values, layer_key: "layer", pool_id: pool.id })
        .execute();
    },
    table: "pool_layers"
  }
] as const;

const createPoolRow = async ({ engine }: { engine: Engine }) => {
  const { entitlementId, limitDefId } = await createEntitlement({ engine });
  const row = {
    entitlement_id: entitlementId,
    key: "root",
    kind: "shared",
    limit_def_id: limitDefId,
    sibling_priority: 0
  } as const;
  const { id } = await engine.insertInto("pools").values(row).returning("id").executeTakeFirstOrThrow();

  return { id, row };
};

type PoolRoot = Awaited<ReturnType<typeof createPoolRow>>;

const poolFaults = [
  {
    attempt: ({ engine, root }: { engine: Engine; root: PoolRoot }) =>
      engine
        .insertInto("pools")
        .values({ ...root.row, key: "second" })
        .execute(),
    code: UNIQUE_VIOLATION,
    constraint: "pools_entitlement_parent_priority_unique",
    fault: "a second root with the same priority"
  },
  {
    attempt: ({ engine, root }: { engine: Engine; root: PoolRoot }) =>
      engine
        .insertInto("pools")
        .values({ ...root.row, cap_tolerance: 1, key: "second", sibling_priority: 1 })
        .execute(),
    code: CHECK_VIOLATION,
    constraint: "pools_cap_tolerance_check",
    fault: "a tolerance without a hard cap"
  },
  {
    attempt: ({ engine, root }: { engine: Engine; root: PoolRoot }) =>
      engine
        .insertInto("pools")
        .values({ ...root.row, key: "child", parent_pool_id: root.id, soft_cap: 1 })
        .execute(),
    code: CHECK_VIOLATION,
    constraint: "pools_soft_cap_root_check",
    fault: "a soft cap on a child"
  },
  {
    attempt: ({ engine, root }: { engine: Engine; root: PoolRoot }) =>
      engine.updateTable("pools").set({ parent_pool_id: root.id }).where("id", "=", root.id).execute(),
    code: CHECK_VIOLATION,
    constraint: "pools_parent_not_self_check",
    fault: "its own parent"
  },
  {
    attempt: async ({ engine, root }: { engine: Engine; root: PoolRoot }) => {
      const other = await engine
        .insertInto("limit_defs")
        .values({ key: "other", type: "capacity" })
        .returning("id")
        .executeTakeFirstOrThrow();
      const revision = await engine
        .insertInto("limit_def_revisions")
        .values({ limit_def_id: other.id, revision: 1 })
        .returning("id")
        .executeTakeFirstOrThrow();
      const { planRevisionId } = await engine
        .selectFrom("revision_entitlements")
        .select("plan_def_revision_id as planRevisionId")
        .executeTakeFirstOrThrow();
      const entitlement = await engine
        .insertInto("revision_entitlements")
        .values({ limit_def_id: other.id, limit_def_revision_id: revision.id, plan_def_revision_id: planRevisionId })
        .returning("id")
        .executeTakeFirstOrThrow();

      return engine
        .insertInto("pools")
        .values({ ...root.row, entitlement_id: entitlement.id, limit_def_id: other.id, parent_pool_id: root.id })
        .execute();
    },
    code: FOREIGN_KEY_VIOLATION,
    constraint: "pools_parent_fk",
    fault: "a parent under another limit"
  }
] as const;

const createPublishedVersion = async ({ engine }: { engine: Engine }) => {
  await engine.insertInto("catalog_versions").values({ checksum: CHECKSUM, migration_name: "a", version: 1 }).execute();
};

// Each lists a revision of one definition under another one of the same kind.
const manifestCases = [
  {
    constraint: "catalog_version_plans_revision_fk",
    kind: "plan",
    list: async ({ engine }: { engine: Engine }) => {
      const revisionId = await createPlanRevision({ engine });
      const other = await engine
        .insertInto("plan_defs")
        .values({ assignment_entity_type: "individual", key: "other" })
        .returning("id")
        .executeTakeFirstOrThrow();

      await engine
        .insertInto("catalog_version_plans")
        .values({ catalog_version: 1, plan_def_id: other.id, plan_def_revision_id: revisionId })
        .execute();
    }
  },
  {
    constraint: "catalog_version_grants_revision_fk",
    kind: "grant",
    list: async ({ engine }: { engine: Engine }) => {
      const [first, other] = await engine
        .insertInto("grant_defs")
        .values([
          { key: "first", type: "boolean" },
          { key: "other", type: "boolean" }
        ])
        .returning("id")
        .execute();
      const revision = await engine
        .insertInto("grant_def_revisions")
        .values({ grant_def_id: first?.id ?? "", grant_type: "boolean", revision: 1 })
        .returning("id")
        .executeTakeFirstOrThrow();

      await engine
        .insertInto("catalog_version_grants")
        .values({ catalog_version: 1, grant_def_id: other?.id ?? "", grant_def_revision_id: revision.id })
        .execute();
    }
  },
  {
    constraint: "catalog_version_limits_revision_fk",
    kind: "limit",
    list: async ({ engine }: { engine: Engine }) => {
      const [first, other] = await engine
        .insertInto("limit_defs")
        .values([
          { key: "first", type: "capacity" },
          { key: "other", type: "capacity" }
        ])
        .returning("id")
        .execute();
      const revision = await engine
        .insertInto("limit_def_revisions")
        .values({ limit_def_id: first?.id ?? "", revision: 1 })
        .returning("id")
        .executeTakeFirstOrThrow();

      await engine
        .insertInto("catalog_version_limits")
        .values({ catalog_version: 1, limit_def_id: other?.id ?? "", limit_def_revision_id: revision.id })
        .execute();
    }
  },
  {
    constraint: "catalog_version_namespaces_revision_fk",
    kind: "namespace",
    list: async ({ engine }: { engine: Engine }) => {
      const [first, other] = await engine
        .insertInto("namespaces")
        .values([{ key: "first" }, { key: "other" }])
        .returning("id")
        .execute();
      const revision = await engine
        .insertInto("namespace_revisions")
        .values({ namespace_id: first?.id ?? "", revision: 1 })
        .returning("id")
        .executeTakeFirstOrThrow();

      await engine
        .insertInto("catalog_version_namespaces")
        .values({ catalog_version: 1, namespace_id: other?.id ?? "", namespace_revision_id: revision.id })
        .execute();
    }
  }
] as const;

// A plan revision that grants one grant and one limit.
const createUsedDefinitions = async ({ engine }: { engine: Engine }) => {
  const { limitDefId } = await createEntitlement({ engine });
  const { planRevisionId } = await engine
    .selectFrom("revision_entitlements")
    .select("plan_def_revision_id as planRevisionId")
    .executeTakeFirstOrThrow();
  const { grantDefId } = await createValueSetup({ definitionType: "boolean", engine, index: 0, planRevisionId });

  return { grantDefId, limitDefId };
};

const insertGrantRevision = async ({ engine, revision }: { engine: Engine; revision: RevisionCase }) => {
  const grantDef = await engine
    .insertInto("grant_defs")
    .values({ key: "grant", type: revision.definitionType })
    .returning("id")
    .executeTakeFirstOrThrow();

  return engine
    .insertInto("grant_def_revisions")
    .values({ ...revision.values, grant_def_id: grantDef.id, revision: 1 })
    .execute();
};

const itWithRules = itWithEngine.extend<{ engine: Engine }>({
  engine: async ({ database }, use) => use(engineOf({ db: database.db }))
});

describe("the engine's grant rules", () => {
  itWithRules.for(revisionAccepted)("accepts a matching $definitionType revision", async (revision, { engine }) => {
    await expect(insertGrantRevision({ engine, revision })).resolves.toBeDefined();
  });

  itWithRules.for(revisionRefused)(
    "refuses a $definitionType revision $fault",
    async ({ constraint, ...revision }, { engine }) => {
      await expect(insertGrantRevision({ engine, revision })).rejects.toMatchObject({ constraint });
    }
  );

  itWithRules.for(valueAccepted)("accepts a matching $grantType rule value", async (value, { engine }) => {
    const planRevisionId = await createPlanRevision({ engine });

    await expect(insertValue({ engine, index: 0, planRevisionId, value })).resolves.toBeDefined();
  });

  itWithRules.for(valueRefused)(
    "refuses a $grantType rule value $fault",
    async ({ constraint, ...value }, { engine }) => {
      const planRevisionId = await createPlanRevision({ engine });

      await expect(insertValue({ engine, index: 0, planRevisionId, value })).rejects.toMatchObject({ constraint });
    }
  );

  itWithRules("refuses an option selection on a grant that is not an enum set", async ({ engine }) => {
    const planRevisionId = await createPlanRevision({ engine });
    const setup = await createValueSetup({ definitionType: "enum", engine, index: 0, planRevisionId });
    await engine
      .insertInto("grant_rule_values")
      .values({
        enum_option_id: setup.optionId,
        grant_def_id: setup.grantDefId,
        grant_def_revision_id: setup.grantRevisionId,
        grant_rule_id: setup.ruleId,
        grant_type: "enum",
        plan_def_revision_id: planRevisionId
      })
      .execute();

    const selection = engine
      .insertInto("grant_rule_enum_selections")
      .values({
        grant_def_id: setup.grantDefId,
        grant_def_revision_id: setup.grantRevisionId,
        grant_rule_id: setup.ruleId,
        grant_type: "enum",
        option_id: setup.optionId
      })
      .execute();

    await expect(selection).rejects.toMatchObject({ constraint: GRANT_ENUM_SELECTION_TYPE_CHECK });
  });
});

describe.for(layerTables)("the layers of $table", ({ insert, table }) => {
  itWithRules.for(layerCases.filter(({ check }) => check === null))("accepts $name", async ({ values }, { engine }) => {
    await expect(insert({ engine, values })).resolves.toBeUndefined();
  });

  itWithRules.for(layerCases.filter(({ check }) => check !== null))(
    "refuses $name",
    async ({ check, values }, { engine }) => {
      await expect(insert({ engine, values })).rejects.toMatchObject({ constraint: `${table}_${check}` });
    }
  );
});

describe("the engine's published catalog", () => {
  itWithRules.for(manifestCases)(
    "cannot list a $kind revision of another definition",
    async ({ constraint, list }, { engine }) => {
      await createPublishedVersion({ engine });

      await expect(list({ engine })).rejects.toMatchObject({ code: FOREIGN_KEY_VIOLATION, constraint });
    }
  );

  itWithRules.for([
    { constraint: "plan_revision_grants_grant_revision_fk", kind: "grant", table: "grant_defs" },
    { constraint: "revision_entitlements_limit_revision_fk", kind: "limit", table: "limit_defs" }
  ] as const)("keeps a $kind definition that a plan uses", async ({ constraint, kind, table }, { engine }) => {
    const used = await createUsedDefinitions({ engine });
    const id = kind === "grant" ? used.grantDefId : used.limitDefId;

    await expect(engine.deleteFrom(table).where("id", "=", id).execute()).rejects.toMatchObject({
      code: FOREIGN_KEY_VIOLATION,
      constraint
    });
    expect(await engine.selectFrom(table).select("id").where("id", "=", id).execute()).toHaveLength(1);
  });

  itWithRules("records a migration once in the ledger", async ({ engine }) => {
    await createPublishedVersion({ engine });
    const again = engine
      .insertInto("catalog_versions")
      .values({ checksum: CHECKSUM, migration_name: "a", version: 2 })
      .execute();

    await expect(again).rejects.toMatchObject({
      code: UNIQUE_VIOLATION,
      constraint: "catalog_versions_migration_name_unique"
    });
  });
});

describe("the engine's pools and namespaces", () => {
  itWithRules.for(poolFaults)("refuses a pool with $fault", async ({ attempt, code, constraint }, { engine }) => {
    const root = await createPoolRow({ engine });

    await expect(attempt({ engine, root })).rejects.toMatchObject({ code, constraint });
  });

  itWithRules.for(["", "A", "1a", "a-", "a_b", "a\n"])(
    "refuses the namespace key %j, which cannot stand in a path",
    async (key, { engine }) => {
      await expect(engine.insertInto("namespaces").values({ key }).execute()).rejects.toMatchObject({
        code: CHECK_VIOLATION,
        constraint: "namespaces_key_pattern_check"
      });
    }
  );
});
