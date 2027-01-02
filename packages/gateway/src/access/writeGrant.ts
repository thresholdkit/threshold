import type { Transaction } from "kysely";

import { type FailureOutput, type SuccessOutput, nook, type ReadonlyList } from "@thresholdkit/utilities";

import type { ActionContext } from "../composition/defineAction";
import type { Subject } from "../identity/subject";

import { checkGrant, ruleErrors } from "../authorization/rules";
import { lockKeys } from "../identity/lockKeys";
import { lockInstance } from "../ownership/lockInstance";
import { writeTransaction } from "../shared/writeTransaction";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { scopesWithId } from "../structure/scopeId";
import { accessErrors } from "./accessErrors";
import { readGrantableRole } from "./bindingStore";

// The one path to giving a role at the target: locks in order, reads and checks, then runs `write` in the same
// transaction. The keys among `receivers` are locked in the statement that locks the caller's, and `live` says which of
// them may still receive.
export const writeGrant = async <Output extends SuccessOutput | FailureOutput>({
  context,
  receivers,
  roleId,
  write
}: {
  context: ActionContext;
  receivers: ReadonlyList<Subject>;
  roleId: string;
  write: (a: { live: ReadonlySet<Subject>; tx: Transaction<unknown> }) => Promise<Output>;
}) => {
  const { chain } = context.resolution;
  const [target] = chain;
  // Below the instance the access is read before the transaction, because it asks the owner stores, on other
  // connections. At the instance it is read after the locks instead.
  const accessBelowInstance = target.kind === INSTANCE_KIND ? null : await context.access();

  return writeTransaction({
    db: context.db,
    run: async (tx) => {
      if (accessBelowInstance === null) {
        await lockInstance({ tx });
      }

      const live = await lockKeys({ subjects: [context.principal, ...receivers], tx });

      if (!live.has(context.principal)) {
        return nook({ code: ruleErrors.forbidden.code });
      }

      const access = accessBelowInstance ?? (await context.instanceAccess({ tx }));
      const ownerScopes = scopesWithId(chain);
      const role = await readGrantableRole({ ownerScopes, roleId, tx });

      if (role === undefined) {
        return nook({ code: accessErrors.roleNotFound.code });
      }

      const checked = checkGrant({ access, role, targetKind: target.kind });

      return checked.ok ? write({ live, tx }) : checked;
    }
  });
};
