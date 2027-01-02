import type { Nullable, ReadonlyList } from "@thresholdkit/utilities";

import { expectTypeOf } from "vite-plus/test";

import type { GrantDefinition } from "../catalog/grantDefinition";
import type { Condition, conditionContent } from "./conditions";
import type { Comparison, NumberBuilder } from "./numberBuilder";
import type { EnumBuilder, EnumSetBuilder } from "./optionBuilders";

import { structure } from "../testing/sampleStructure.testUtils";
import { createThreshold } from "./createThreshold";

const th = createThreshold({ host: "https://threshold.example.com", key: "key", structure });
const days = th.grant("history-days");
const models = th.grant("models");
const tier = th.grant("tier");
const bounds = { max: 3, mid: 2, min: 1 };

const sso = th.grant("sso");

expectTypeOf<keyof typeof sso>().toEqualTypeOf<"key" | "type" | "definition" | typeof conditionContent>();
expectTypeOf(sso.key).toEqualTypeOf<"sso">();
expectTypeOf(sso.type).toEqualTypeOf<"boolean">();
expectTypeOf(sso).toExtend<Condition>();
expectTypeOf(days).not.toExtend<Condition>();

expectTypeOf(days.key).toEqualTypeOf<"history-days">();
expectTypeOf(days.type).toEqualTypeOf<"number">();
expectTypeOf<keyof typeof days>().toEqualTypeOf<"key" | "type" | "definition" | "is">();
expectTypeOf(
  days.is((q) => {
    expectTypeOf(q).toEqualTypeOf<NumberBuilder>();
    const both = q.all(q.gte(bounds.min), q.lt(bounds.mid));
    expectTypeOf(q.any(both, q.eq(bounds.max))).toEqualTypeOf<Comparison>();

    return q.between({ max: bounds.mid, min: bounds.min });
  })
).toEqualTypeOf<Condition>();

expectTypeOf(tier.key).toEqualTypeOf<"tier">();
expectTypeOf(tier.type).toEqualTypeOf<"enum">();
expectTypeOf<keyof typeof tier>().toEqualTypeOf<"key" | "type" | "definition" | "is">();
expectTypeOf(tier.is("standard")).toEqualTypeOf<Condition>();
expectTypeOf(
  tier.is((q) => {
    expectTypeOf(q).toEqualTypeOf<EnumBuilder<"standard" | "priority">>();
    expectTypeOf<Parameters<typeof q.any>[number]>().toEqualTypeOf<"standard" | "priority">();

    return q.any("standard", "priority");
  })
).toEqualTypeOf<Condition>();

expectTypeOf(models.key).toEqualTypeOf<"models">();
expectTypeOf(models.type).toEqualTypeOf<"enumSet">();
expectTypeOf<keyof typeof models>().toEqualTypeOf<"key" | "type" | "definition" | "includes">();
expectTypeOf(models.includes("gpt")).toEqualTypeOf<Condition>();
expectTypeOf(
  models.includes((q) => {
    expectTypeOf(q).toEqualTypeOf<EnumSetBuilder<"gpt" | "claude">>();

    return q.any(q.all("gpt", "claude"), "gpt");
  })
).toEqualTypeOf<Condition>();

expectTypeOf<Awaited<ReturnType<typeof sso.definition>>>().toEqualTypeOf<{
  readonly key: "sso";
  readonly type: "boolean";
}>();
expectTypeOf<Awaited<ReturnType<typeof days.definition>>>().toEqualTypeOf<{
  readonly key: "history-days";
  readonly max: Nullable<number>;
  readonly min: Nullable<number>;
  readonly type: "number";
  readonly valueType: "integer";
}>();
// The server may have more options than the structure.
expectTypeOf<Awaited<ReturnType<typeof tier.definition>>>().toEqualTypeOf<{
  readonly key: "tier";
  readonly options: ReadonlyList<string>;
  readonly type: "enum";
}>();
expectTypeOf<Awaited<ReturnType<typeof models.definition>>>().toEqualTypeOf<{
  readonly key: "models";
  readonly options: ReadonlyList<string>;
  readonly type: "enumSet";
}>();
expectTypeOf(th.grants).returns.resolves.toEqualTypeOf<ReadonlyList<GrantDefinition>>();
