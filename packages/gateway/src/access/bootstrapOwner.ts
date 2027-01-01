import type { MaintenanceDb } from "@thresholdkit/postgres";
import type { Kysely, Transaction } from "kysely";

import { type FailureOutput, type Nullable, type SuccessOutput, type UnionOf, nook, ok } from "@thresholdkit/utilities";
import { P, match } from "ts-pattern";

import { gatewayRows } from "../database/gatewayRows";
import { gatewayTables } from "../database/gatewayTables";
import { turnRowSecurityOff } from "../database/turnRowSecurityOff";
import { isExpiringKey } from "../identity/isExpiringKey";
import { KEY_HASH_BYTES, createKey } from "../identity/keyFormat";
import { lockKeys } from "../identity/lockKeys";
import { createKeySubject, type Subject } from "../identity/subject";
import { instanceOwnerStore } from "../ownership/instanceOwnerStore";
import { writeTransaction } from "../shared/writeTransaction";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { accessErrors } from "./accessErrors";
import { findKeyId, insertKey, readKeyId } from "./keyStore";
import { ROOT_KEY_NOT_DELIVERED } from "./rootKeyNotDelivered";

// Writes the new key to where the operator reads it. It returns `nook()` when it could not. It must not log the key, and
// it must end: other first starts wait while it runs, and no timeout applies by default.
export type DeliverRootKey<Failure extends FailureOutput = FailureOutput> = (
  plaintext: string
) => Promise<SuccessOutput | Failure>;

// What a successful `bootstrapOwner` did.
export const bootstrapOutcomes = {
  alreadyBootstrapped: "already_bootstrapped",
  minted: "minted",
  seeded: "seeded"
} as const;
const errorCodes = {
  rootKeyNotDelivered: ROOT_KEY_NOT_DELIVERED,
  rootKeyOutputMissing: "root_key_output_missing",
  seedKeyInactive: "seed_key_inactive"
} as const;
// Another call made the owner first. A failure, so that what this one wrote is rolled back.
const lost = "owner_exists" as const;

const ROOT_KEY_NAME = "root";
const SEED_KEY_NAME = "seed";

type CreatedOutcome = typeof bootstrapOutcomes.minted | typeof bootstrapOutcomes.seeded;
type RefusalCode = Exclude<UnionOf<typeof errorCodes>, typeof errorCodes.rootKeyNotDelivered>;
// The failure of `deliver` is kept apart, so that none of its codes can be taken for one of the gateway.
type NotDelivered<Failure> = FailureOutput<{ code: typeof errorCodes.rootKeyNotDelivered; failure: Failure }>;
type BootstrapOutput<Failure> =
  | SuccessOutput<{ outcome: CreatedOutcome }>
  | SuccessOutput<{ outcome: typeof bootstrapOutcomes.alreadyBootstrapped; seedKeyIgnored: boolean }>
  | FailureOutput<{ code: RefusalCode }>
  | NotDelivered<Failure>;
type WriteOutput<Failure> =
  | SuccessOutput<{ outcome: CreatedOutcome }>
  | SuccessOutput<{ outcome: typeof bootstrapOutcomes.alreadyBootstrapped }>
  | FailureOutput<{ code: RefusalCode }>
  | FailureOutput<{ code: typeof lost }>
  | NotDelivered<Failure>;

// The table holds one row, so of all the calls that get here one inserts it. An insert beside one that is under way
// waits for it to commit or roll back.
const claimInstance = async ({ subject, tx }: { subject: Subject; tx: Transaction<unknown> }) => {
  const claimed = await gatewayRows.withNamed({
    db: tx,
    named: { owner_instance: true },
    run: (named) =>
      gatewayTables(named)
        .insertInto("instance_owner")
        .values({ subject })
        .onConflict((conflict) => conflict.column("singleton").doNothing())
        .returning("subject")
        .executeTakeFirst()
  });

  return claimed !== undefined;
};

// The key of the hash, made now unless it is there already. An owner must be live and not expire, so it is locked and
// read again.
const seedOwner = async ({ seedKeyHash, tx }: { seedKeyHash: Buffer; tx: Transaction<unknown> }) => {
  // Checked here because the database's refusal carries the bytes in its detail, which may get logged.
  if (seedKeyHash.length !== KEY_HASH_BYTES) {
    throw new Error(`The seed key hash must be ${KEY_HASH_BYTES} bytes, a SHA-256 digest.`);
  }

  const inserted = await insertKey({
    expiresAt: null,
    keyHash: seedKeyHash,
    lastFour: null,
    name: SEED_KEY_NAME,
    tx
  });
  if (!inserted.ok && inserted.code !== accessErrors.conflict.code) {
    throw new Error(`The seed key was not stored: ${inserted.code}.`);
  }

  const id = inserted.ok ? inserted.id : await readKeyId({ keyHash: seedKeyHash, tx });
  const subject = createKeySubject(id);
  const live = await lockKeys({ subjects: [subject], tx });

  if (!live.has(subject) || (await isExpiringKey({ subject, tx }))) {
    return nook({ code: errorCodes.seedKeyInactive });
  }

  return (await claimInstance({ subject, tx })) ? ok({ outcome: bootstrapOutcomes.seeded }) : nook({ code: lost });
};

// The new row is this transaction's own, so it is live and nothing else can change it before the commit.
const mintOwner = async <Failure extends FailureOutput>({
  deliver,
  tx
}: {
  deliver: DeliverRootKey<Failure>;
  tx: Transaction<unknown>;
}) => {
  const { keyHash, lastFour, plaintext } = createKey();
  const inserted = await insertKey({ expiresAt: null, keyHash, lastFour, name: ROOT_KEY_NAME, tx });

  if (!inserted.ok) {
    // A key made just now, without an expiry, can neither be expired nor have a hash that is taken: this is a bug.
    throw new Error(`The root key was not stored: ${inserted.code}.`);
  }

  if (!(await claimInstance({ subject: createKeySubject(inserted.id), tx }))) {
    return nook({ code: lost });
  }

  // Only the call that owns the instance delivers, and before the commit: a delivery that fails leaves nothing behind.
  const delivered = await deliver(plaintext);

  return delivered.ok
    ? ok({ outcome: bootstrapOutcomes.minted })
    : nook({ code: errorCodes.rootKeyNotDelivered, failure: delivered });
};

// Whether the seed key has no effect: no key has its hash, or the owner is another key. A key that is revoked or
// expired still owns the instance. Only reads: no key is locked or written.
const isSeedKeyIgnored = async ({ db, seedKeyHash }: { db: Kysely<unknown>; seedKeyHash: Nullable<Buffer> }) => {
  if (seedKeyHash === null) {
    return false;
  }

  const owner = await instanceOwnerStore.ownerOf({ db, scopeId: INSTANCE_KIND });
  const keyId = await findKeyId({ db, keyHash: seedKeyHash });

  return keyId === null || owner !== createKeySubject(keyId);
};

type InstanceOwnerState = { hasOwner: false } | { hasOwner: true; seedKeyIgnored: boolean };

// Whether the instance has an owner, and whether the seed key of `seedKeyHash` has no effect because of it. It writes
// nothing and names the rows it reads, so unlike `bootstrapOwner` it also works for a login that the policies apply to.
export const readInstanceOwner = async ({
  db,
  seedKeyHash
}: {
  db: Kysely<unknown>;
  seedKeyHash: Nullable<Buffer>;
}): Promise<InstanceOwnerState> =>
  (await instanceOwnerStore.ownerOf({ db, scopeId: INSTANCE_KIND })) === null
    ? { hasOwner: false }
    : { hasOwner: true, seedKeyIgnored: await isSeedKeyIgnored({ db, seedKeyHash }) };

// Read outside the transaction, so that it judges the owner that won, also when this call lost the race.
const answerAlreadyBootstrapped = async ({ db, seedKeyHash }: { db: Kysely<unknown>; seedKeyHash: Nullable<Buffer> }) =>
  ok({ outcome: bootstrapOutcomes.alreadyBootstrapped, seedKeyIgnored: await isSeedKeyIgnored({ db, seedKeyHash }) });

// Makes the instance's first owner: the seed key when its hash is given, or else a new key, whose plaintext `deliver`
// receives once. Safe to run on every start and by several processes at once. A failure of `deliver` is returned as
// `failure`; one that throws is a bug, which is thrown on. Either way nothing is stored.
// `db` logs in as the owner of the tables; Postgres refuses any login that their policies apply to.
export const bootstrapOwner = async <Failure extends FailureOutput = never>({
  db,
  deliver,
  seedKeyHash
}: {
  db: MaintenanceDb;
  deliver: Nullable<DeliverRootKey<Failure>>;
  seedKeyHash: Nullable<Buffer>;
}): Promise<BootstrapOutput<Failure>> => {
  const written = await writeTransaction<WriteOutput<Failure>>({
    db,
    run: async (tx) => {
      await turnRowSecurityOff({ tx });

      if ((await instanceOwnerStore.ownerOf({ db: tx, scopeId: INSTANCE_KIND })) !== null) {
        return ok({ outcome: bootstrapOutcomes.alreadyBootstrapped });
      }

      if (seedKeyHash !== null) {
        return seedOwner({ seedKeyHash, tx });
      }

      return deliver === null ? nook({ code: errorCodes.rootKeyOutputMissing }) : mintOwner({ deliver, tx });
    }
  });

  return match(written)
    .with(P.union({ code: lost }, { outcome: bootstrapOutcomes.alreadyBootstrapped }), () =>
      answerAlreadyBootstrapped({ db, seedKeyHash })
    )
    .otherwise((output) => output);
};
