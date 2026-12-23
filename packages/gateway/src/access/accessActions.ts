import type { PermissionCatalog } from "../authorization/permissionCatalog";
import type { OwnerStores } from "../ownership/ownerStoreOf";

import { defineBindingActions } from "./bindingActions";
import { defineKeyActions } from "./keyActions";
import { defineOwnershipActions } from "./ownershipActions";
import { defineRoleActions } from "./roleActions";

// The gateway's own actions. Their names are reserved, so no module declares one.
export const defineAccessActions = ({
  catalog,
  membershipKind,
  owners,
  scopeKinds
}: {
  catalog: PermissionCatalog;
  membershipKind: string;
  owners: OwnerStores;
  scopeKinds: readonly string[];
}) => ({
  ...defineBindingActions({ catalog }),
  ...defineKeyActions({ catalog, owners }),
  ...defineOwnershipActions({ membershipKind, owners, scopeKinds }),
  ...defineRoleActions({ catalog, membershipKind, scopeKinds })
});
