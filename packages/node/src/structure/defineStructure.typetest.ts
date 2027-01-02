import { expectTypeOf } from "vite-plus/test";

import { createThreshold } from "../client/createThreshold";
import { defineStructure } from "./defineStructure";

const structure = defineStructure({
  grants: {
    123: { type: "boolean" },
    "456": { max: null, min: 0, type: "number", valueType: "integer" },
    tier: { options: ["standard", "priority"], type: "enum" }
  },
  version: null
});

expectTypeOf(structure.grants.tier.options).toEqualTypeOf<readonly ["standard", "priority"]>();

// A number and the same text are one name.
const th = createThreshold({ host: "http://localhost:3000", key: "key", structure });

expectTypeOf(th.grant).parameter(0).toEqualTypeOf<"123" | "456" | "tier">();
expectTypeOf(th.grant("123").type).toEqualTypeOf<"boolean">();
expectTypeOf(th.grant("456").type).toEqualTypeOf<"number">();
expectTypeOf(th.grant("tier").type).toEqualTypeOf<"enum">();
