import { createCommands } from "@thresholdkit/engine";
import { nook, ok } from "@thresholdkit/utilities";
import { P, match } from "ts-pattern";
import { z } from "zod";

import type { PermissionCatalog } from "../authorization/permissionCatalog";

import { accessPermissions } from "../authorization/permissions";
import { checkNewRole } from "../authorization/rules";
import { actionClasses, defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { reservedName } from "../composition/reservedNames";
import { defineNameSchema } from "../shared/defineNameSchema";
import { writeTransaction } from "../shared/writeTransaction";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { scopesWithId, scopeWithIdOrNull } from "../structure/scopeId";
import { accessErrorCodes } from "./accessErrorCodes";
import { deleteRole, insertRole, listRoles } from "./roleStore";

// The width of the column.
const ROLE_NAME_LENGTH = 64;

const roleCommands = createCommands(reservedName.roles, ["create", "delete", "list"]);

const createInput = z.strictObject({
  name: defineNameSchema(ROLE_NAME_LENGTH),
  permissions: z.array(z.string()).transform((names) => [...new Set(names)]),
  scopeKind: z.string()
});
const createOutput = z.object({ id: z.string() });
const listInput = z.strictObject({});
const listedRole = z.object({
  id: z.string(),
  name: z.string(),
  ownerScope: z.object({ id: z.string(), kind: z.string() }).nullable(),
  permissions: z.array(z.string()),
  predefined: z.boolean(),
  scopeKind: z.string()
});
const listOutput = z.object({ roles: z.array(listedRole) });
const deleteInput = z.strictObject({ roleId: z.guid() });
const deleteOutput = z.object({});

export const defineRoleActions = ({
  catalog,
  membershipKind,
  scopeKinds
}: {
  catalog: PermissionCatalog;
  membershipKind: string;
  scopeKinds: readonly string[];
}) =>
  defineActions({
    actions: {
      create: defineAction({
        class: actionClasses.management,
        input: createInput,
        output: createOutput,
        policy: { permission: accessPermissions.rolesManage },
        run: async ({ context, input }) => {
          const [target] = context.resolution.chain;
          // Other kinds are made at the membership scope only, so a scope below the instance never makes a role that every
          // scope can use.
          const createdAt = input.scopeKind === INSTANCE_KIND ? INSTANCE_KIND : membershipKind;

          if (!scopeKinds.includes(input.scopeKind) || target.kind !== createdAt) {
            return nook({ code: accessErrorCodes.kindMismatch });
          }

          const checked = checkNewRole({ access: await context.access(), catalog, role: input });

          if (!checked.ok) {
            return checked;
          }

          const inserted = await writeTransaction({
            db: context.db,
            run: (tx) => insertRole({ ...input, owner: scopeWithIdOrNull(target), tx })
          });

          return inserted.ok ? ok({ output: { id: inserted.id } }) : inserted;
        }
      }),
      delete: defineAction({
        class: actionClasses.management,
        input: deleteInput,
        output: deleteOutput,
        policy: { permission: accessPermissions.rolesManage },
        run: async ({ context, input }) => {
          const [target] = context.resolution.chain;
          const deleted = await writeTransaction({
            db: context.db,
            run: (tx) => deleteRole({ owner: scopeWithIdOrNull(target), roleId: input.roleId, tx })
          });

          return deleted.ok ? ok({ output: {} }) : deleted;
        }
      }),
      list: defineAction({
        class: actionClasses.read,
        input: listInput,
        output: listOutput,
        policy: { list: true },
        run: async ({ context }) => {
          // An instance binding can name only an instance role, which has no owner, so the stored scope is enough here.
          const withInstanceRoles = match(await context.visibility())
            .with({ everything: true }, () => true)
            .with({ bound: P.select(), everything: false }, (bound) => bound.some(({ kind }) => kind === INSTANCE_KIND))
            .exhaustive();
          // The open policy lets in only a caller related to a scope in the chain, and it may see the roles of all of them.
          const ownerScopes = scopesWithId(context.resolution.chain);
          const roles = await listRoles({ db: context.db, ownerScopes, scopeKinds, withInstanceRoles });

          return ok({ output: { roles } });
        }
      })
    },
    commands: roleCommands
  });
