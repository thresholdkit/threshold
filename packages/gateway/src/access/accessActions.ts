import type { PermissionCatalog } from "../authorization/permissionCatalog";
import type { OwnerReader } from "../ownership/defineOwnerStore";

import { defineBindingActions } from "./bindingActions";
import { defineKeyActions } from "./keyActions";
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
  owners: Readonly<Record<string, OwnerReader>>;
  scopeKinds: readonly string[];
}) => ({
  ...defineBindingActions({ catalog }),
  ...defineKeyActions({ catalog, owners }),
  ...defineRoleActions({ catalog, membershipKind, scopeKinds })
});
