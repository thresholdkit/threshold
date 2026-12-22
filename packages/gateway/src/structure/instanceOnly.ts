import { ok } from "@thresholdkit/utilities";

import { defineStructure, INSTANCE_KIND, targetKinds } from "./defineStructure";

const instanceScope = { kind: INSTANCE_KIND } as const;

export const instanceOnly = defineStructure({
  defaultScope: instanceScope,
  membershipKind: INSTANCE_KIND,
  resolve: async () =>
    ok({ resolution: { chain: [instanceScope], target: { kind: targetKinds.tenant, tenant: null } } }),
  scopeKinds: [INSTANCE_KIND]
});
