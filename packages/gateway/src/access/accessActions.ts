import type { PermissionCatalog } from "../authorization/permissionCatalog";

import { defineBindingActions } from "./bindingActions";
import { defineRoleActions } from "./roleActions";

// The gateway's own actions. Their names are reserved, so no module declares one.
export const defineAccessActions = ({
  catalog,
  membershipKind,
  scopeKinds
}: {
  catalog: PermissionCatalog;
  membershipKind: string;
  scopeKinds: readonly string[];
}) => ({
  ...defineBindingActions({ catalog }),
  ...defineRoleActions({ catalog, membershipKind, scopeKinds })
});
