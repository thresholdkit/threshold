import { defineThresholdComposition, instanceOnly } from "@thresholdkit/gateway";

import { tenancy } from "./tenancy";

export const composition = defineThresholdComposition({ modules: [], structure: instanceOnly, tenancy });
