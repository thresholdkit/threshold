import { nook, ok, createCommands } from "@thresholdkit/utilities";
import { z } from "zod";

import type { PermissionCatalog } from "../authorization/permissionCatalog";

import { accessPermissions } from "../authorization/permissions";
import { checkRevoke, ruleErrors } from "../authorization/rules";
import { actionClasses } from "../composition/actionClasses";
import { defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { reservedPrefix } from "../composition/reservedPrefixes";
import { EXAMPLE_SUBJECT, subjectSchema } from "../identity/subject";
import { writeTransaction } from "../shared/writeTransaction";
import { accessErrors } from "./accessErrors";
import { emptyAnswerSchema } from "./answerSchemas";
import { deleteBinding, insertBinding, listBindings, readBoundRole } from "./bindingStore";
import { writeGrant } from "./writeGrant";

const bindingCommands = createCommands(reservedPrefix.bindings, ["grant", "list", "revoke"]);

const grantInput = z
  .strictObject({
    roleId: z.guid().meta({ description: "The role to grant at the scope of the request." }),
    subject: subjectSchema.meta({
      description: "Who gets the role: an API key or a user.",
      examples: [EXAMPLE_SUBJECT]
    })
  })
  .meta({ id: "GrantRoleRequest" });
const grantOutput = z
  .object({ id: z.string().meta({ description: "The id of the role binding, which removing it takes." }) })
  .meta({ id: "CreatedRoleBinding" });
const listInput = z.strictObject({});
const listedBinding = z
  .object({
    id: z.string().meta({ description: "The id of the role binding." }),
    roleId: z.string().meta({ description: "The role that is granted." }),
    subject: z.string().meta({ description: "Who has the role: an API key or a user." })
  })
  .meta({ id: "RoleBinding" });
const listOutput = z.object({ bindings: z.array(listedBinding) }).meta({ id: "RoleBindingList" });
const revokeInput = z.strictObject({
  bindingId: z.guid().meta({ description: "The id of the role binding to remove." })
});

// The scope that a binding is made, listed or removed at is always the target, never anything in the input.
export const defineBindingActions = ({ catalog }: { catalog: PermissionCatalog }) =>
  defineActions({
    actions: {
      grant: defineAction({
        class: actionClasses.management,
        errors: [
          ruleErrors.escalation,
          ruleErrors.forbidden,
          ruleErrors.kindMismatch,
          accessErrors.conflict,
          accessErrors.roleNotFound,
          accessErrors.subjectNotFound
        ],
        input: grantInput,
        output: grantOutput,
        policy: { permission: accessPermissions.bindingsManage },
        run: async ({ context, input }) => {
          const [target] = context.resolution.chain;
          const granted = await writeGrant({
            context,
            receivers: [input.subject],
            roleId: input.roleId,
            write: async ({ live, tx }) => {
              // After the grant check, so only a caller that may grant the role learns whether a key exists.
              if (!live.has(input.subject)) {
                return nook({ code: accessErrors.subjectNotFound.code });
              }

              return insertBinding({ roleId: input.roleId, scope: target, subject: input.subject, tx });
            }
          });

          return granted.ok ? ok({ output: { id: granted.id } }) : granted;
        },
        summary: "Grants a role to a user or an API key at a scope."
      }),
      list: defineAction({
        class: actionClasses.read,
        input: listInput,
        output: listOutput,
        policy: { permission: accessPermissions.bindingsManage },
        run: async ({ context }) => {
          const [target] = context.resolution.chain;

          return ok({ output: { bindings: await listBindings({ db: context.db, scope: target }) } });
        },
        summary: "Lists the role bindings at a scope."
      }),
      revoke: defineAction({
        class: actionClasses.security,
        errors: [ruleErrors.escalation, ruleErrors.forbidden, accessErrors.bindingNotFound],
        input: revokeInput,
        output: emptyAnswerSchema,
        policy: { permission: accessPermissions.bindingsManage },
        run: async ({ context, input }) => {
          const [target] = context.resolution.chain;
          const access = await context.access();
          const revoked = await writeTransaction({
            db: context.db,
            run: async (tx) => {
              const role = await readBoundRole({ bindingId: input.bindingId, scope: target, tx });

              if (role === undefined) {
                return nook({ code: accessErrors.bindingNotFound.code });
              }

              const checked = checkRevoke({ access, catalog, role, targetKind: target.kind });

              return checked.ok ? deleteBinding({ bindingId: input.bindingId, scope: target, tx }) : checked;
            }
          });

          return revoked.ok ? ok({ output: {} }) : revoked;
        },
        summary: "Removes a role binding from a scope."
      })
    },
    commands: bindingCommands
  });
