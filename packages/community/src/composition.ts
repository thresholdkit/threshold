import { defineComposition, instanceOnly } from "@thresholdkit/gateway";

import { tenancy } from "./tenancy";

export const composition = defineComposition({ modules: [], structure: instanceOnly, tenancy });
