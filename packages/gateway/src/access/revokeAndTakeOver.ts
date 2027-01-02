import type { Kysely } from "kysely";

import { nook, ok, type ReadonlyList } from "@thresholdkit/utilities";

import { ruleErrors } from "../authorization/rules";
import { lockKeys } from "../identity/lockKeys";
import { createKeySubject, type Subject } from "../identity/subject";
import { ownershipErrors } from "../ownership/defineOwnerStore";
import { instanceOwnerStore } from "../ownership/instanceOwnerStore";
import { lockInstance } from "../ownership/lockInstance";
import { moveScopes } from "../ownership/moveOwnedScopes";
import { type OwnerStores } from "../ownership/ownerStoreOf";
import { ownsAny } from "../ownership/ownsAny";
import { writeTransaction } from "../shared/writeTransaction";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { accessErrors } from "./accessErrors";
import { hasKey, revokeLockedKeys } from "./keyStore";

// Revokes a key and moves every scope that it owns to the instance owner, who is the caller, all or nothing. The locks
// are taken in the order of every write that changes owners: the instance, owner rows outermost kind first, then keys.
export const revokeAndTakeOver = async ({
  db,
  keyId,
  owners,
  principal,
  scopeKinds
}: {
  db: Kysely<unknown>;
  keyId: string;
  owners: OwnerStores;
  principal: Subject;
  scopeKinds: ReadonlyList<string>;
}) =>
  writeTransaction({
    db,
    run: async (tx) => {
      await lockInstance({ tx });

      // Under the lock, so the caller stays the instance owner until the commit.
      if ((await instanceOwnerStore.ownerOf({ db: tx, scopeId: INSTANCE_KIND })) !== principal) {
        return nook({ code: ruleErrors.forbidden.code });
      }

      const subject = createKeySubject(keyId);

      // The instance owner's own key: `recoverOwner` is the way to replace it.
      if (subject === principal) {
        return nook({ code: accessErrors.ownerKey.code });
      }

      if (!(await hasKey({ keyId, tx }))) {
        return nook({ code: accessErrors.keyNotFound.code });
      }

      const transferred = await moveScopes({
        kinds: scopeKinds.filter((kind) => kind !== INSTANCE_KIND),
        owners,
        previousOwners: [subject],
        to: principal,
        tx,
        within: null
      });
      // Both keys in one statement. A write that gives the revoked key a scope locks its row, so it has committed by
      // now, and the last look sees it, or it waits and then finds the key revoked.
      const live = await lockKeys({ subjects: [principal, subject], tx });

      if (!live.has(principal)) {
        return nook({ code: ruleErrors.forbidden.code });
      }

      await revokeLockedKeys({ keyIds: [keyId], tx });

      return (await ownsAny({ owners, subjects: [subject], tx }))
        ? nook({ code: ownershipErrors.ownershipBusy.code })
        : ok({ transferred });
    }
  });
