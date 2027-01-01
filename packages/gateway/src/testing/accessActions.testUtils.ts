import { defineAccessActions } from "../access/accessActions";
import { INSTANCE_KIND } from "../structure/defineStructure";

// The gateway's own actions, for their names. Those of a composition have the same.
export const accessActions = defineAccessActions({
  catalog: new Map(),
  membershipKind: INSTANCE_KIND,
  owners: {},
  scopeKinds: [INSTANCE_KIND]
});
