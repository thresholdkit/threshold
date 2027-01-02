import type { ExpressionBuilder, Kysely, Transaction } from "kysely";

import { arrayAgg, anyOf } from "@thresholdkit/postgres";
import { type Nullable, nook, ok, type ReadonlyList } from "@thresholdkit/utilities";
import { jsonBuildObject } from "kysely/helpers/postgres";

import type { GatewayDB } from "../database/gatewayDb";
import type { Subject } from "../identity/subject";

import { now } from "../database/expressions/columnTypes";
import { gatewayRows } from "../database/gatewayRows";
import { gatewayTables } from "../database/gatewayTables";
import { array } from "../identity/expressions/array";
import { jsonStripNulls } from "../identity/expressions/jsonStripNulls";
import { keySubject } from "../identity/expressions/keySubject";
import { isStillLiveKey } from "../identity/isLiveKey";
import { INSTANCE_KIND, type ScopeRef } from "../structure/defineStructure";
import { accessErrors } from "./accessErrors";
import { isAt, namedBindingsAt } from "./bindingStore";
import { keyIdOf } from "./expressions/keyIdOf";

// Answers conflict for a hash that a key already has, after waiting for an insert of it that is under way. Refuses an
// expiry that has passed on the database's clock: the row is inserted by then, so the caller rolls back.
export const insertKey = async ({
  expiresAt,
  keyHash,
  lastFour,
  name,
  tx
}: {
  expiresAt: Nullable<string>;
  keyHash: Buffer;
  // Null for a key that the gateway did not make.
  lastFour: Nullable<string>;
  name: string;
  tx: Transaction<unknown>;
}) => {
  const inserted = await gatewayRows.withNamed({
    db: tx,
    named: { key_hashes: [keyHash] },
    run: (named) =>
      gatewayTables(named)
        .insertInto("keys")
        .values({ expires_at: expiresAt, key_hash: keyHash, last_four: lastFour, name })
        .onConflict((conflict) => conflict.column("key_hash").doNothing())
        .returning((eb) => ["id", isStillLiveKey(eb).$castTo<boolean>().as("live")])
        .executeTakeFirst()
  });

  if (inserted === undefined) {
    return nook({ code: accessErrors.conflict.code });
  }

  return inserted.live ? ok({ id: inserted.id }) : nook({ code: accessErrors.expiryInPast.code });
};

// The id of the key that has this hash, or null when no key has it.
export const findKeyId = async ({
  db,
  keyHash
}: {
  db: Kysely<unknown>;
  keyHash: Buffer;
}): Promise<Nullable<string>> => {
  const [key] = await gatewayRows.readNamed({
    db,
    named: { key_hashes: [keyHash] },
    query: (named) => gatewayTables(named).selectFrom("keys").select("id").where("key_hash", "=", keyHash)
  });

  return key?.id ?? null;
};

// The id of the key that has this hash. Keys are never deleted, so after a conflict there is one.
export const readKeyId = async ({ keyHash, tx }: { keyHash: Buffer; tx: Transaction<unknown> }) => {
  const id = await findKeyId({ db: tx, keyHash });

  if (id === null) {
    throw new Error("A key with this hash is missing after a conflict on it.");
  }

  return id;
};

const isBoundAt = (scope: ScopeRef) => (eb: ExpressionBuilder<GatewayDB, "keys">) =>
  eb(
    "keys.id",
    "in",
    eb
      .selectFrom("role_bindings")
      .select((bindings) => keyIdOf(bindings).as("key_id"))
      .where(isAt(scope))
  );

// The keys bound at exactly this scope. Never their hashes. The bindings at the scope name the keys.
export const listKeys = async ({ db, scope }: { db: Kysely<unknown>; scope: ScopeRef }) =>
  gatewayRows.readNamed({
    db,
    named: namedBindingsAt(scope),
    query: (named) =>
      gatewayRows.nameFound({
        as: "bound",
        db: named,
        found: gatewayTables(named)
          .selectFrom("role_bindings")
          .select((bindings) => keyIdOf(bindings).as("keyId"))
          .where(isAt(scope)),
        named: { key_ids: "keyId" },
        read: (bound) =>
          gatewayTables(named)
            .selectFrom("keys")
            .select([
              "keys.id",
              "keys.name",
              "keys.last_four as lastFour",
              "keys.created_at as createdAt",
              "keys.expires_at as expiresAt",
              "keys.revoked_at as revokedAt"
            ])
            .where((eb) => eb("keys.id", "in", eb.selectFrom(bound.as("bound")).select("bound.keyId")))
            .orderBy("keys.name")
            .orderBy("keys.id")
      })
  });

// Every binding of the key, at any scope, with the permissions of its role.
export const readKeyBindings = async ({ db, subject }: { db: Kysely<unknown>; subject: Subject }) =>
  gatewayRows.readNamed({
    db,
    named: { binding_subjects: [subject] },
    query: (named) =>
      gatewayRows.nameFound({
        as: "bound",
        db: named,
        found: gatewayTables(named)
          .selectFrom("role_bindings")
          .select([
            "role_bindings.role_id as roleId",
            "role_bindings.scope_id as scopeId",
            "role_bindings.scope_kind as scopeKind"
          ])
          .where("role_bindings.subject", "=", subject),
        named: { granted_roles: "roleId" },
        read: (bound) =>
          gatewayTables(named)
            .selectFrom(bound.as("bound"))
            .select((eb) => [
              // A check constraint guarantees that only the instance has no id, so the stripped object is a ScopeRef.
              jsonStripNulls(jsonBuildObject({ id: eb.ref("bound.scopeId"), kind: eb.ref("bound.scopeKind") }))
                .$castTo<ScopeRef>()
                .as("scope"),
              array(
                eb
                  .selectFrom("role_permissions")
                  .select("role_permissions.permission")
                  .whereRef("role_permissions.role_id", "=", "bound.roleId")
              ).as("permissions")
            ])
            .orderBy("bound.scopeKind")
            .orderBy("bound.scopeId")
      })
  });

// The keys bound at the instance that are neither revoked nor expired. It cannot name its rows before it has read them,
// so it works only for the login that owns the tables. Recovery reads this both for what it revokes and for its last
// look, and it has to judge a key live as `lockKeys` does, on the clock and not at the start of the transaction: a key
// that this counts and `lockKeys` does not would be left unrevoked, and found by the last look.
export const readLiveInstanceKeys = async ({ tx }: { tx: Transaction<unknown> }) => {
  const { subjects } = await gatewayTables(tx)
    .selectNoFrom((eb) =>
      array(
        eb
          .selectFrom("keys")
          .select((key) => keySubject(key.ref("keys.id")).as("subject"))
          .where(isStillLiveKey)
          .where(isBoundAt({ kind: INSTANCE_KIND }))
          .orderBy("keys.id")
      ).as("subjects")
    )
    .executeTakeFirstOrThrow();

  return subjects;
};

// Locks the key's row until the transaction ends. False when the key was already revoked, or there is none.
export const revokeKey = async ({ keyId, tx }: { keyId: string; tx: Transaction<unknown> }) => {
  const revoked = await gatewayRows.withNamed({
    db: tx,
    named: { key_ids: [keyId] },
    run: (named) =>
      gatewayTables(named)
        .updateTable("keys")
        .set({ revoked_at: now })
        .where("id", "=", keyId)
        .where("revoked_at", "is", null)
        .returning("id")
        .executeTakeFirst()
  });

  return revoked !== undefined;
};

// Revokes those of the keys that are not revoked yet, and returns their ids. One statement takes the rows in no set
// order, so the caller has locked them by id already.
export const revokeLockedKeys = async ({ keyIds, tx }: { keyIds: ReadonlyList<string>; tx: Transaction<unknown> }) => {
  const { revokedIds } = await gatewayRows.withNamed({
    db: tx,
    named: { key_ids: keyIds },
    run: (named) =>
      gatewayTables(named)
        .with("revoked", (qb) =>
          qb
            .updateTable("keys")
            .set({ revoked_at: now })
            .where("id", "=", anyOf(keyIds))
            .where("revoked_at", "is", null)
            .returning("id")
        )
        .selectFrom("revoked")
        .select((eb) => arrayAgg(eb.ref("id")).as("revokedIds"))
        .executeTakeFirstOrThrow()
  });

  return revokedIds;
};

export const hasKey = async ({ keyId, tx }: { keyId: string; tx: Transaction<unknown> }) => {
  const keys = await gatewayRows.readNamed({
    db: tx,
    named: { key_ids: [keyId] },
    query: (db) => gatewayTables(db).selectFrom("keys").select("id").where("id", "=", keyId)
  });

  return keys.length > 0;
};
