import { expectTypeOf } from "vite-plus/test";

import { structure } from "../testing/sampleStructure.testUtils";
import { createThreshold } from "./createThreshold";

const th = createThreshold({ structure });

expectTypeOf(th.grant("sso")).toEqualTypeOf<{ readonly key: "sso"; readonly type: "boolean" }>();
expectTypeOf(th.grant("history-days")).toEqualTypeOf<{ readonly key: "history-days"; readonly type: "number" }>();
expectTypeOf(th.grant("tier")).toEqualTypeOf<{ readonly key: "tier"; readonly type: "enum" }>();
expectTypeOf(th.grant("models")).toEqualTypeOf<{ readonly key: "models"; readonly type: "enumSet" }>();
