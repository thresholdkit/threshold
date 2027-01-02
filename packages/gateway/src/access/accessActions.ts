import type { ReadonlyList } from "@thresholdkit/utilities";

import type { PermissionCatalog } from "../authorization/permissionCatalog";
import type { OwnerStores } from "../ownership/ownerStoreOf";

import { defineBindingActions } from "./bindingActions";
import { defineKeyActions } from "./keyActions";
import { defineOwnershipActions } from "./ownershipActions";
import { defineRoleActions } from "./roleActions";

// The gateway's own actions, built once for a composition. Their names are reserved, so no module declares one. Each set
// is a member of its own, since the sets share short names.
export const defineAccessActions = ({
  catalog,
  membershipKind,
  owners,
  scopeKinds
}: {
  catalog: PermissionCatalog;
  membershipKind: string;
  owners: OwnerStores;
  scopeKinds: ReadonlyList<string>;
}) => ({
  bindings: defineBindingActions({ catalog }),
  keys: defineKeyActions({ catalog, owners, scopeKinds }),
  ownership: defineOwnershipActions({ membershipKind, owners, scopeKinds }),
  roles: defineRoleActions({ catalog, membershipKind, scopeKinds })
});

export type AccessActions = ReturnType<typeof defineAccessActions>;
