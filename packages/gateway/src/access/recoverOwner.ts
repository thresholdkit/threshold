import type { MaintenanceDb } from "@thresholdkit/postgres";
import type { Transaction } from "kysely";

import { type FailureOutput, type SuccessOutput, type UnionOf, nook, ok, unique } from "@thresholdkit/utilities";

import type { Composition } from "../composition/defineThresholdComposition";
import type { DeliverRootKey } from "./bootstrapOwner";

import { toOwnerStores } from "../authorization/authorizer";
import { turnRowSecurityOff } from "../database/turnRowSecurityOff";
import { createKey } from "../identity/keyFormat";
import { lockKeys, splitSubjects } from "../identity/lockKeys";
import { createKeySubject, type Subject } from "../identity/subject";
import { ownershipErrorCodes } from "../ownership/defineOwnerStore";
import { instanceOwnerStore } from "../ownership/instanceOwnerStore";
import { lockInstance } from "../ownership/lockInstance";
import { moveScopes } from "../ownership/moveOwnedScopes";
import { type OwnerStores, withInstanceStore } from "../ownership/ownerStoreOf";
import { writeTransaction } from "../shared/writeTransaction";
import { INSTANCE_KIND, type ScopeRef } from "../structure/defineStructure";
import { insertKey, readLiveInstanceKeys, revokeLockedKeys } from "./keyStore";

const errorCodes = { notBootstrapped: "not_bootstrapped", ownershipBusy: ownershipErrorCodes.ownershipBusy } as const;

const RECOVERY_KEY_NAME = "recovery";

type RecoverOutput =
  | SuccessOutput<{ revoked: readonly string[]; transferred: readonly ScopeRef[] }>
  | FailureOutput<{ code: UnionOf<typeof errorCodes> }>;

// Whether any of `subjects` still owns a scope of any kind.
const ownsAny = async ({
  owners,
  subjects,
  tx
}: {
  owners: OwnerStores;
  subjects: readonly Subject[];
  tx: Transaction<unknown>;
}) => {
  // One at a time: a transaction has one connection.
  for (const store of Object.values(withInstanceStore(owners))) {
    const owned = await store.ownedBy({ db: tx, subjects });

    if (owned.length > 0) {
      return true;
    }
  }

  return false;
};

// The way back in when no key that can act owns the instance, or when one that does has leaked. It makes a new key the
// instance owner and moves to it every scope that the old owner held; with `revokeOthers`, also those of every live key
// bound at the instance, and it revokes them and the old owner's key. Database access is the authority: there is no
// caller, and `db` logs in as the owner of the tables. Postgres may end it with a deadlock error, having changed
// nothing, and it can then be run again.
export const recoverOwner = async ({
  composition: { modules, structure },
  db,
  deliver,
  revokeOthers
}: {
  composition: {
    modules: Composition<unknown, string>["modules"];
    structure: { scopeKinds: readonly string[] };
  };
  db: MaintenanceDb;
  deliver: DeliverRootKey;
  revokeOthers: boolean;
}): Promise<RecoverOutput> => {
  const owners = toOwnerStores(modules);

  return writeTransaction<RecoverOutput>({
    db,
    run: async (tx) => {
      // Before anything: the server's login would find no key to revoke and report success.
      await turnRowSecurityOff({ tx });
      // First in the lock order: until the commit, nothing gives access at the instance, or makes a key that has such
      // access an owner.
      await lockInstance({ tx });
      const previous = await instanceOwnerStore.ownerOf({ db: tx, scopeId: INSTANCE_KIND });

      if (previous === null) {
        return nook({ code: errorCodes.notBootstrapped });
      }

      const { keyHash, lastFour, plaintext } = createKey();
      const inserted = await insertKey({ expiresAt: null, keyHash, lastFour, name: RECOVERY_KEY_NAME, tx });

      if (!inserted.ok) {
        // A key made just now, without an expiry, can neither be expired nor have a hash that is taken: this is a bug.
        throw new Error(`The recovery key was not stored: ${inserted.code}.`);
      }

      const owner = createKeySubject(inserted.id);
      const claimed = await instanceOwnerStore.transfer({ from: previous, scopeId: INSTANCE_KIND, to: owner, tx });

      if (!claimed.ok) {
        return nook({ code: errorCodes.ownershipBusy });
      }

      // The new key has no binding, so it is not among these.
      const others = revokeOthers ? await readLiveInstanceKeys({ tx }) : [];
      const previousOwners = unique([previous, ...others]);
      const moved = await moveScopes({
        kinds: structure.scopeKinds.filter((kind) => kind !== INSTANCE_KIND),
        owners,
        previousOwners,
        to: owner,
        tx,
        within: null
      });
      // All keys by id in one statement, last in the lock order. The old owner's too, also when it is not revoked: a
      // change of the instance owner waits for what its key is doing. A user, a revoked key or a missing one has no row
      // to lock, and does not stop the recovery.
      const mayAct = await lockKeys({ subjects: previousOwners, tx });
      const revoked = revokeOthers ? await revokeLockedKeys({ keyIds: splitSubjects(mayAct).keyIds, tx }) : [];

      // The last look. Anything found means that a write got past the locks.
      const stillBound = revokeOthers ? await readLiveInstanceKeys({ tx }) : [];

      if (stillBound.length > 0 || (await ownsAny({ owners, subjects: previousOwners, tx }))) {
        return nook({ code: errorCodes.ownershipBusy });
      }

      // Last, before the commit: a delivery that fails leaves everything as it was.
      await deliver(plaintext);

      return ok({ revoked, transferred: [{ kind: INSTANCE_KIND }, ...moved] });
    }
  });
};
