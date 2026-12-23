import { nook, ok } from "@thresholdkit/utilities";
import { P, match } from "ts-pattern";

import type { Policy } from "../composition/defineAction";
import type { PermissionCatalog } from "./permissionCatalog";

import { accessPermissions } from "./permissions";

export type ScopeAccess = { isOwner: boolean; permissions: ReadonlySet<string> };

type Role = { permissions: readonly string[]; scopeKind: string };

const grantErrorCodes = {
  escalation: "escalation",
  forbidden: "forbidden",
  kindMismatch: "kind_mismatch"
} as const;

const roleErrorCodes = {
  escalation: "escalation",
  forbidden: "forbidden",
  permissionNotApplicable: "permission_not_applicable",
  unknownPermission: "unknown_permission"
} as const;

const holdsAll = ({ access, permissions }: { access: ScopeAccess; permissions: readonly string[] }) =>
  permissions.every((name) => access.permissions.has(name));

// An open policy asks for a relation to the target, not for anything `access` holds, so the authorizer answers it.
export const isAllowed = ({ access, policy }: { access: ScopeAccess; policy: Exclude<Policy, { list: true }> }) =>
  match(policy)
    .returnType<boolean>()
    .with({ permission: P.select(P.string) }, (permission) => access.permissions.has(permission))
    .with({ owner: true }, () => access.isOwner)
    .exhaustive();

// For granting a role at the scope `access` was computed for.
export const checkGrant = ({ access, role, targetKind }: { access: ScopeAccess; role: Role; targetKind: string }) => {
  if (!access.permissions.has(accessPermissions.bindingsManage)) {
    return nook({ code: grantErrorCodes.forbidden });
  }

  if (role.scopeKind !== targetKind) {
    return nook({ code: grantErrorCodes.kindMismatch });
  }

  return holdsAll({ access, permissions: role.permissions }) ? ok() : nook({ code: grantErrorCodes.escalation });
};

const revokeErrorCodes = { escalation: "escalation", forbidden: "forbidden" } as const;

// For taking a role away at the scope `access` was computed for. A name the code has dropped, or that does not apply at
// the target's kind, grants nothing there, so it does not count, and a binding to a role that holds it can be removed.
export const checkRevoke = ({
  access,
  catalog,
  role,
  targetKind
}: {
  access: ScopeAccess;
  catalog: PermissionCatalog;
  role: Pick<Role, "permissions">;
  targetKind: string;
}) => {
  if (!access.permissions.has(accessPermissions.bindingsManage)) {
    return nook({ code: revokeErrorCodes.forbidden });
  }

  const granted = role.permissions.filter((name) => catalog.get(name)?.includes(targetKind));

  return holdsAll({ access, permissions: granted }) ? ok() : nook({ code: revokeErrorCodes.escalation });
};

// `access` is the creator's where the role is made. The catalog decides which names exist: only it knows the kinds they
// apply at, and the database may still hold a name the code has dropped.
export const checkNewRole = ({
  access,
  catalog,
  role
}: {
  access: ScopeAccess;
  catalog: PermissionCatalog;
  role: Role;
}) => {
  if (!access.permissions.has(accessPermissions.rolesManage)) {
    return nook({ code: roleErrorCodes.forbidden });
  }

  if (!role.permissions.every((name) => catalog.has(name))) {
    return nook({ code: roleErrorCodes.unknownPermission });
  }

  if (!role.permissions.every((name) => catalog.get(name)?.includes(role.scopeKind))) {
    return nook({ code: roleErrorCodes.permissionNotApplicable });
  }

  // An owner holds every permission that applies at the role's kind, also one that applies only inside its own scope.
  return access.isOwner || holdsAll({ access, permissions: role.permissions })
    ? ok()
    : nook({ code: roleErrorCodes.escalation });
};
