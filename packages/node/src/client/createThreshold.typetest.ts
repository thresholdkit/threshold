import { expectTypeOf } from "vite-plus/test";

import type { Condition } from "./conditions";
import type { Comparison, NumberBuilder } from "./numberBuilder";
import type { EnumBuilder, EnumSetBuilder } from "./optionBuilders";

import { structure } from "../testing/sampleStructure.testUtils";
import { createThreshold } from "./createThreshold";

const th = createThreshold({ structure });
const days = th.grant("history-days");
const models = th.grant("models");
const tier = th.grant("tier");
const bounds = { max: 3, mid: 2, min: 1 };

expectTypeOf(th.grant("sso")).toEqualTypeOf<{ readonly key: "sso"; readonly type: "boolean" } & Condition>();
expectTypeOf(th.grant("sso")).toExtend<Condition>();
expectTypeOf(days).not.toExtend<Condition>();

expectTypeOf(days.key).toEqualTypeOf<"history-days">();
expectTypeOf(days.type).toEqualTypeOf<"number">();
expectTypeOf<keyof typeof days>().toEqualTypeOf<"key" | "type" | "is">();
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
expectTypeOf<keyof typeof tier>().toEqualTypeOf<"key" | "type" | "is">();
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
expectTypeOf<keyof typeof models>().toEqualTypeOf<"key" | "type" | "includes">();
expectTypeOf(models.includes("gpt")).toEqualTypeOf<Condition>();
expectTypeOf(
  models.includes((q) => {
    expectTypeOf(q).toEqualTypeOf<EnumSetBuilder<"gpt" | "claude">>();

    return q.any(q.all("gpt", "claude"), "gpt");
  })
).toEqualTypeOf<Condition>();
