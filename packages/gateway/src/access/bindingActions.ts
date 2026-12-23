import { createCommands } from "@thresholdkit/engine";
import { nook, ok } from "@thresholdkit/utilities";
import { z } from "zod";

import type { PermissionCatalog } from "../authorization/permissionCatalog";

import { accessPermissions } from "../authorization/permissions";
import { checkGrant, checkRevoke } from "../authorization/rules";
import { actionClasses, defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { reservedName } from "../composition/reservedNames";
import { lockKeys } from "../identity/lockKeys";
import { subjectSchema } from "../identity/subject";
import { lockInstance } from "../ownership/lockInstance";
import { writeTransaction } from "../shared/writeTransaction";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { scopesWithId } from "../structure/scopeId";
import { accessErrorCodes } from "./accessErrorCodes";
import { deleteBinding, insertBinding, listBindings, readBoundRole, readGrantableRole } from "./bindingStore";

const bindingCommands = createCommands(reservedName.bindings, ["grant", "list", "revoke"]);

const grantInput = z.strictObject({ roleId: z.guid(), subject: subjectSchema });
const grantOutput = z.object({ id: z.string() });
const listInput = z.strictObject({});
const listedBinding = z.object({ id: z.string(), roleId: z.string(), subject: z.string() });
const listOutput = z.object({ bindings: z.array(listedBinding) });
const revokeInput = z.strictObject({ bindingId: z.guid() });
const revokeOutput = z.object({});

// The scope that a binding is made, listed or removed at is always the target, never anything in the input.
export const defineBindingActions = ({ catalog }: { catalog: PermissionCatalog }) =>
  defineActions({
    actions: {
      grant: defineAction({
        class: actionClasses.management,
        input: grantInput,
        output: grantOutput,
        policy: { permission: accessPermissions.bindingsManage },
        run: async ({ context, input }) => {
          const { chain } = context.resolution;
          const [target] = chain;
          // Below the instance the access is read before the transaction, because it asks the owner stores, on other
          // connections. At the instance it is read after the locks instead.
          const accessBelowInstance = target.kind === INSTANCE_KIND ? null : await context.access();

          const granted = await writeTransaction({
            db: context.db,
            run: async (tx) => {
              if (accessBelowInstance === null) {
                await lockInstance({ tx });
              }

              const live = await lockKeys({ subjects: [context.principal, input.subject], tx });

              if (!live.has(context.principal)) {
                return nook({ code: accessErrorCodes.forbidden });
              }

              const access = accessBelowInstance ?? (await context.instanceAccess({ tx }));
              const ownerScopes = scopesWithId(chain);
              const role = await readGrantableRole({ ownerScopes, roleId: input.roleId, tx });

              if (role === undefined) {
                return nook({ code: accessErrorCodes.roleNotFound });
              }

              const checked = checkGrant({ access, role, targetKind: target.kind });

              if (!checked.ok) {
                return checked;
              }

              // After the grant check, so only a caller that may grant the role learns whether a key exists.
              if (!live.has(input.subject)) {
                return nook({ code: accessErrorCodes.subjectNotFound });
              }

              return insertBinding({ roleId: input.roleId, scope: target, subject: input.subject, tx });
            }
          });

          return granted.ok ? ok({ output: { id: granted.id } }) : granted;
        }
      }),
      list: defineAction({
        class: actionClasses.read,
        input: listInput,
        output: listOutput,
        policy: { permission: accessPermissions.bindingsManage },
        run: async ({ context }) => {
          const [target] = context.resolution.chain;

          return ok({ output: { bindings: await listBindings({ db: context.db, scope: target }) } });
        }
      }),
      revoke: defineAction({
        class: actionClasses.security,
        input: revokeInput,
        output: revokeOutput,
        policy: { permission: accessPermissions.bindingsManage },
        run: async ({ context, input }) => {
          const [target] = context.resolution.chain;
          const access = await context.access();
          const revoked = await writeTransaction({
            db: context.db,
            run: async (tx) => {
              const role = await readBoundRole({ bindingId: input.bindingId, scope: target, tx });

              if (role === undefined) {
                return nook({ code: accessErrorCodes.bindingNotFound });
              }

              const checked = checkRevoke({ access, catalog, role, targetKind: target.kind });

              return checked.ok ? deleteBinding({ bindingId: input.bindingId, scope: target, tx }) : checked;
            }
          });

          return revoked.ok ? ok({ output: {} }) : revoked;
        }
      })
    },
    commands: bindingCommands
  });
