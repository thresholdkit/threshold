// Rows that the data rules of the engine's schema need, each with the parents it cannot exist without.
import { type EngineDB, ENGINE_SCHEMA } from "@thresholdkit/engine";
import { type Kysely, type Insertable } from "kysely";

export type Engine = Kysely<EngineDB>;
export type GrantType = EngineDB["grant_defs"]["type"];
type ValueScalars = Partial<
  Pick<Insertable<EngineDB["grant_rule_values"]>, "boolean_value" | "number_decimal_value" | "number_integer_value">
>;
export type ValueCase = {
  definitionType: GrantType;
  grantType: GrantType;
  scalars?: ValueScalars;
  withOption?: boolean;
};

export const engineOf = ({ db }: { db: Kysely<unknown> }): Engine =>
  db.withSchema(ENGINE_SCHEMA).withTables<EngineDB>();

export const createPlanRevision = async ({ engine }: { engine: Engine }) => {
  const planDef = await engine
    .insertInto("plan_defs")
    .values({ assignment_entity_type: "individual", key: "plan" })
    .returning("id")
    .executeTakeFirstOrThrow();
  const planRevision = await engine
    .insertInto("plan_def_revisions")
    .values({ cycle_period: "monthly", plan_def_id: planDef.id, revision: 1 })
    .returning("id")
    .executeTakeFirstOrThrow();

  return planRevision.id;
};

export const createEntitlement = async ({ engine }: { engine: Engine }) => {
  const planRevisionId = await createPlanRevision({ engine });
  const limitDef = await engine
    .insertInto("limit_defs")
    .values({ key: "limit", type: "capacity" })
    .returning("id")
    .executeTakeFirstOrThrow();
  const limitRevision = await engine
    .insertInto("limit_def_revisions")
    .values({ limit_def_id: limitDef.id, revision: 1 })
    .returning("id")
    .executeTakeFirstOrThrow();
  const entitlement = await engine
    .insertInto("revision_entitlements")
    .values({
      limit_def_id: limitDef.id,
      limit_def_revision_id: limitRevision.id,
      plan_def_revision_id: planRevisionId
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  return { entitlementId: entitlement.id, limitDefId: limitDef.id, limitRevisionId: limitRevision.id };
};

// Each case gets its own definition, revision, option, plan grant and rule, so one refused row cannot mask another.
export const createValueSetup = async ({
  definitionType,
  engine,
  index,
  planRevisionId
}: {
  definitionType: GrantType;
  engine: Engine;
  index: number;
  planRevisionId: string;
}) => {
  const grantDef = await engine
    .insertInto("grant_defs")
    .values({ key: `grant-${index}`, type: definitionType })
    .returning("id")
    .executeTakeFirstOrThrow();
  const grantRevision = await engine
    .insertInto("grant_def_revisions")
    .values({ grant_def_id: grantDef.id, grant_type: definitionType, revision: 1 })
    .returning("id")
    .executeTakeFirstOrThrow();
  const option = await engine
    .insertInto("grant_def_enum_values")
    .values({ grant_def_revision_id: grantRevision.id, value: "option" })
    .returning("id")
    .executeTakeFirstOrThrow();
  await engine
    .insertInto("plan_revision_grants")
    .values({
      grant_def_id: grantDef.id,
      grant_def_revision_id: grantRevision.id,
      grant_type: definitionType,
      plan_def_revision_id: planRevisionId
    })
    .execute();
  const rule = await engine
    .insertInto("grant_rules")
    .values({ key: `rule-${index}`, plan_def_revision_id: planRevisionId, priority: index + 1 })
    .returning("id")
    .executeTakeFirstOrThrow();

  return { grantDefId: grantDef.id, grantRevisionId: grantRevision.id, optionId: option.id, ruleId: rule.id };
};

export const insertValue = async ({
  engine,
  index,
  planRevisionId,
  value
}: {
  engine: Engine;
  index: number;
  planRevisionId: string;
  value: ValueCase;
}) => {
  const setup = await createValueSetup({
    definitionType: value.definitionType,
    engine,
    index,
    planRevisionId
  });

  return engine
    .insertInto("grant_rule_values")
    .values({
      ...value.scalars,
      ...(value.withOption === true ? { enum_option_id: setup.optionId } : {}),
      grant_def_id: setup.grantDefId,
      grant_def_revision_id: setup.grantRevisionId,
      grant_rule_id: setup.ruleId,
      grant_type: value.grantType,
      plan_def_revision_id: planRevisionId
    })
    .execute();
};
