import { nook, ok, unique, createCommands, type ReadonlyList } from "@thresholdkit/utilities";
import { P, match } from "ts-pattern";
import { z } from "zod";

import type { PermissionCatalog } from "../authorization/permissionCatalog";

import { accessPermissions } from "../authorization/permissions";
import { checkNewRole, ruleErrors } from "../authorization/rules";
import { actionClasses } from "../composition/actionClasses";
import { defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { reservedPrefix } from "../composition/reservedPrefixes";
import { defineNameSchema } from "../shared/defineNameSchema";
import { writeTransaction } from "../shared/writeTransaction";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { scopesWithId, scopeWithIdOrNull } from "../structure/scopeId";
import { accessErrors } from "./accessErrors";
import { emptyAnswerSchema, scopeSchema } from "./answerSchemas";
import { deleteRole, insertRole, listRoles } from "./roleStore";

// The width of the column.
const ROLE_NAME_LENGTH = 64;

const roleCommands = createCommands(reservedPrefix.roles, ["create", "delete", "list"]);

const createInput = z
  .strictObject({
    name: defineNameSchema(ROLE_NAME_LENGTH).meta({ description: "The name of the role." }),
    permissions: z
      .array(z.string())
      .transform(unique)
      .meta({ description: "The permissions that the role grants.", examples: [[accessPermissions.catalogRead]] }),
    scopeKind: z
      .string()
      .meta({ description: "The kind of scope that the role can be bound at.", examples: [INSTANCE_KIND] })
  })
  .meta({ id: "CreateRoleRequest" });
const createOutput = z
  .object({ id: z.string().meta({ description: "The id of the role, which a grant takes." }) })
  .meta({ id: "CreatedRole" });
const listInput = z.strictObject({});
const listedRole = z
  .object({
    id: z.string().meta({ description: "The id of the role." }),
    name: z.string().meta({ description: "The name of the role." }),
    ownerScope: scopeSchema
      .nullable()
      .meta({ description: "The scope that owns the role, or null for a role that no scope owns." }),
    permissions: z.array(z.string()).meta({ description: "The permissions that the role grants." }),
    predefined: z.boolean().meta({ description: "Whether the role came with the app, not from a request." }),
    scopeKind: z.string().meta({ description: "The kind of scope that the role can be bound at." })
  })
  .meta({ id: "Role" });
const listOutput = z.object({ roles: z.array(listedRole) }).meta({ id: "RoleList" });
const deleteInput = z.strictObject({ roleId: z.guid().meta({ description: "The id of the role to delete." }) });

export const defineRoleActions = ({
  catalog,
  membershipKind,
  scopeKinds
}: {
  catalog: PermissionCatalog;
  membershipKind: string;
  scopeKinds: ReadonlyList<string>;
}) =>
  defineActions({
    actions: {
      create: defineAction({
        class: actionClasses.management,
        errors: [
          ruleErrors.escalation,
          ruleErrors.forbidden,
          ruleErrors.kindMismatch,
          ruleErrors.permissionNotApplicable,
          ruleErrors.unknownPermission,
          accessErrors.conflict
        ],
        input: createInput,
        output: createOutput,
        policy: { permission: accessPermissions.rolesManage },
        run: async ({ context, input }) => {
          const [target] = context.resolution.chain;
          // Other kinds are made at the membership scope only, so a scope below the instance never makes a role that every
          // scope can use.
          const createdAt = input.scopeKind === INSTANCE_KIND ? INSTANCE_KIND : membershipKind;

          if (!scopeKinds.includes(input.scopeKind) || target.kind !== createdAt) {
            return nook({ code: ruleErrors.kindMismatch.code });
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
        },
        summary: "Creates a role: a set of permissions that can be granted at one kind of scope."
      }),
      delete: defineAction({
        class: actionClasses.management,
        errors: [accessErrors.roleInUse, accessErrors.roleNotFound],
        input: deleteInput,
        output: emptyAnswerSchema,
        policy: { permission: accessPermissions.rolesManage },
        run: async ({ context, input }) => {
          const [target] = context.resolution.chain;
          const deleted = await writeTransaction({
            db: context.db,
            run: (tx) => deleteRole({ owner: scopeWithIdOrNull(target), roleId: input.roleId, tx })
          });

          return deleted.ok ? ok({ output: {} }) : deleted;
        },
        summary: "Deletes a role that the scope of the request owns. A role that is still granted is not deleted."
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
        },
        summary: "Lists the roles of a scope and of the scopes that contain it."
      })
    },
    commands: roleCommands
  });
