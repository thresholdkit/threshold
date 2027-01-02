import { nook, ok, unique, createCommands, type ReadonlyList } from "@thresholdkit/utilities";
import { z } from "zod";

import { ruleErrors } from "../authorization/rules";
import { actionClasses } from "../composition/actionClasses";
import { defineAction } from "../composition/defineAction";
import { defineActions } from "../composition/defineActions";
import { reservedPrefix } from "../composition/reservedPrefixes";
import { EXAMPLE_SUBJECT, subjectSchema } from "../identity/subject";
import { ownershipErrors } from "../ownership/defineOwnerStore";
import { instanceOwnerStore } from "../ownership/instanceOwnerStore";
import { isInstanceLevel, lockOwnerRows, readOwnerRows } from "../ownership/lockOwnerRows";
import { moveOwnedScopes } from "../ownership/moveOwnedScopes";
import { type OwnerStores, ownerStoreOf } from "../ownership/ownerStoreOf";
import { writeTransaction } from "../shared/writeTransaction";
import { INSTANCE_KIND, membershipScopeOf } from "../structure/defineStructure";
import { scopeIdOf } from "../structure/scopeId";
import { emptyAnswerSchema } from "./answerSchemas";
import { checkMembership, checkOwnerKeys, newOwnerErrors } from "./checkNewOwner";

const ownershipCommands = createCommands(reservedPrefix.ownership, ["transfer"]);

const transferInput = z
  .strictObject({
    to: subjectSchema.meta({
      description: "The new owner: an API key or a user.",
      examples: [EXAMPLE_SUBJECT]
    })
  })
  .meta({ id: "TransferOwnershipRequest" });

export const defineOwnershipActions = ({
  membershipKind,
  owners,
  scopeKinds
}: {
  membershipKind: string;
  owners: OwnerStores;
  scopeKinds: ReadonlyList<string>;
}) =>
  defineActions({
    actions: {
      transfer: defineAction({
        class: actionClasses.security,
        errors: [...newOwnerErrors.all(), ownershipErrors.sameOwner],
        input: transferInput,
        output: emptyAnswerSchema,
        policy: { owner: true },
        run: async ({ context, input }) => {
          const { chain } = context.resolution;
          const [target, ...containing] = chain;
          // Read before the transaction. The writes below answer owner_changed if any of it has changed by then.
          const from = await ownerStoreOf({ kind: target.kind, owners }).ownerOf({
            db: context.db,
            scopeId: scopeIdOf(target)
          });

          if (from === null) {
            return nook({ code: ownershipErrors.ownerChanged.code });
          }

          if (from === input.to) {
            return nook({ code: ownershipErrors.sameOwner.code });
          }

          // The instance, last in the chain, has its own place in the lock order.
          const rows = await readOwnerRows({
            db: context.db,
            owners,
            scopes: containing.filter(({ kind }) => kind !== INSTANCE_KIND).toReversed()
          });
          const wasInstanceLevel = await isInstanceLevel({ db: context.db, subject: input.to });

          const transferred = await writeTransaction({
            db: context.db,
            run: async (tx) => {
              const instance = target.kind === INSTANCE_KIND || wasInstanceLevel;
              const locked = await lockOwnerRows({ instance, owners, rows, tx });

              if (!locked.ok) {
                return locked;
              }

              const scopes = unique([membershipScopeOf({ chain, membershipKind }), target]);
              const member = await checkMembership({ owner: input.to, owners, scopes, tx });

              if (!member.ok) {
                return member;
              }

              const moved = await moveOwnedScopes({ from, owners, scopeKinds, target, to: input.to, tx });

              if (!moved.ok) {
                return moved;
              }

              const checked = await checkOwnerKeys({
                owner: input.to,
                principal: context.principal,
                tx,
                wasInstanceLevel
              });

              if (!checked.ok) {
                return checked;
              }

              // The gate saw an owner; this asks who it still is. The instance owner is read here, under the lock if one
              // was taken, and never for the instance itself, which has been moved by now.
              const stillOwner =
                context.principal === from ||
                rows.some(({ owner }) => owner === context.principal) ||
                (target.kind !== INSTANCE_KIND &&
                  (await instanceOwnerStore.ownerOf({ db: tx, scopeId: INSTANCE_KIND })) === context.principal);

              return stillOwner ? ok() : nook({ code: ruleErrors.forbidden.code });
            }
          });

          return transferred.ok ? ok({ output: {} }) : transferred;
        },
        summary: "Transfers the ownership of the scope of the request to another API key or user."
      })
    },
    commands: ownershipCommands
  });
