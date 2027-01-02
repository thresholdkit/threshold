import { failureStatuses } from "@thresholdkit/routes";
import { nook, ok, type ReadonlyList } from "@thresholdkit/utilities";
import { P, match } from "ts-pattern";

import type { Policy } from "../composition/defineAction";
import type { PermissionCatalog } from "./permissionCatalog";

import { defineErrors } from "../errors/defineErrors";
import { accessPermissions } from "./permissions";

export type ScopeAccess = { isOwner: boolean; permissions: ReadonlySet<string> };

type Role = { permissions: ReadonlyList<string>; scopeKind: string };

export const ruleErrors = defineErrors({
  escalation: {
    code: "escalation",
    status: failureStatuses.forbidden,
    summary: "The role holds a permission that the caller does not have."
  },
  forbidden: { code: "forbidden", status: failureStatuses.forbidden, summary: "The caller may not do this." },
  kindMismatch: {
    code: "kind_mismatch",
    status: failureStatuses.unprocessableContent,
    summary: "This kind of scope does not fit the request."
  },
  permissionNotApplicable: {
    code: "permission_not_applicable",
    status: failureStatuses.unprocessableContent,
    summary: "A permission of the role does not apply at the role's kind of scope."
  },
  unknownPermission: {
    code: "unknown_permission",
    status: failureStatuses.unprocessableContent,
    summary: "The role names a permission that does not exist."
  }
});

const holdsAll = ({ access, permissions }: { access: ScopeAccess; permissions: ReadonlyList<string> }) =>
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
    return nook({ code: ruleErrors.forbidden.code });
  }

  if (role.scopeKind !== targetKind) {
    return nook({ code: ruleErrors.kindMismatch.code });
  }

  return holdsAll({ access, permissions: role.permissions }) ? ok() : nook({ code: ruleErrors.escalation.code });
};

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
    return nook({ code: ruleErrors.forbidden.code });
  }

  const granted = role.permissions.filter((name) => catalog.get(name)?.includes(targetKind));

  return holdsAll({ access, permissions: granted }) ? ok() : nook({ code: ruleErrors.escalation.code });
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
    return nook({ code: ruleErrors.forbidden.code });
  }

  if (!role.permissions.every((name) => catalog.has(name))) {
    return nook({ code: ruleErrors.unknownPermission.code });
  }

  if (!role.permissions.every((name) => catalog.get(name)?.includes(role.scopeKind))) {
    return nook({ code: ruleErrors.permissionNotApplicable.code });
  }

  // An owner holds every permission that applies at the role's kind, also one that applies only inside its own scope.
  return access.isOwner || holdsAll({ access, permissions: role.permissions })
    ? ok()
    : nook({ code: ruleErrors.escalation.code });
};
