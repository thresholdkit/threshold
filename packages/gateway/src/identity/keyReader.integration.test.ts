import type { Kysely } from "kysely";

// Only a server shows that the database's clock decides expiry and that the subject is built in the query.
import { prepareStorage } from "@thresholdkit/postgres";
import { withTestDatabase } from "@thresholdkit/postgres-testkit";
import { describe, expect, it } from "vite-plus/test";

import { gatewayTables } from "../database/gatewayTables";
import { gatewayTrack } from "../database/gatewayTrack";
import { findActiveKey } from "./keyReader";
import { subjectSchema } from "./subject";

const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;
const MILLISECONDS_PER_SECOND = 1000;
const DAY_MS = HOURS_PER_DAY * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const KEY_HASH_BYTES = 32;

const keyHashOf = (marker: string) => Buffer.alloc(KEY_HASH_BYTES, marker);

const insertKey = async ({
  db,
  expiresAt = null,
  keyHash,
  revokedAt = null
}: {
  db: Kysely<unknown>;
  expiresAt?: Date | null;
  keyHash: Buffer;
  revokedAt?: Date | null;
}) =>
  gatewayTables(db)
    .insertInto("keys")
    .values({ expires_at: expiresAt, key_hash: keyHash, name: "ci", revoked_at: revokedAt })
    .returning("id")
    .executeTakeFirstOrThrow();

describe("findActiveKey against Postgres", () => {
  it("returns the subject of an active key, and null for a revoked, an expired or an unknown key", async () => {
    await withTestDatabase(async ({ db }) => {
      await prepareStorage({ components: [gatewayTrack], db, mode: "apply", scoping: null });
      const active = keyHashOf("active");
      const revoked = keyHashOf("revoked");
      const expired = keyHashOf("expired");
      const { id } = await insertKey({ db, expiresAt: new Date(Date.now() + DAY_MS), keyHash: active });
      await insertKey({ db, keyHash: revoked, revokedAt: new Date() });
      await insertKey({ db, expiresAt: new Date(Date.now() - DAY_MS), keyHash: expired });

      const subject = await findActiveKey({ db, keyHash: active });

      expect(subject).toBe(`key:${id}`);
      expect(subjectSchema.safeParse(subject).success).toBe(true);
      expect(await findActiveKey({ db, keyHash: revoked })).toBeNull();
      expect(await findActiveKey({ db, keyHash: expired })).toBeNull();
      expect(await findActiveKey({ db, keyHash: keyHashOf("unknown") })).toBeNull();
    });
  });
});
