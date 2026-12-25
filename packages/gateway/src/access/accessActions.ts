import type { PermissionCatalog } from "../authorization/permissionCatalog";
import type { OwnerStores } from "../ownership/ownerStoreOf";

import { defineBindingActions } from "./bindingActions";
import { defineKeyActions } from "./keyActions";
import { defineOwnershipActions } from "./ownershipActions";
import { defineRoleActions } from "./roleActions";

// The gateway's own actions. Their names are reserved, so no module declares one. The sets share short names, so their
// actions are listed, never spread into one object.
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
}) => [
  ...Object.values(defineBindingActions({ catalog })),
  ...Object.values(defineKeyActions({ catalog, owners, scopeKinds })),
  ...Object.values(defineOwnershipActions({ membershipKind, owners, scopeKinds })),
  ...Object.values(defineRoleActions({ catalog, membershipKind, scopeKinds }))
];
