// Only a server shows that Postgres refuses the server's login what has to see every row, before anything changes.
import { ok } from "@thresholdkit/utilities";
import { jsonArrayFrom } from "kysely/helpers/postgres";
import { describe, expect } from "vite-plus/test";

import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { array } from "../identity/expressions/array";
import { createKey } from "../identity/keyFormat";
import { bootstrapOwner } from "./bootstrapOwner";
import { recoverOwner } from "./recoverOwner";

const composition = { modules: [], structure: { scopeKinds: ["instance"] } };
const refused = { code: "42501" };

const itWithGateway = createItWithServer(async () => {
  const delivered: string[] = [];
  const deliver = async (plaintext: string) => {
    delivered.push(plaintext);

    return ok();
  };

  return { deliver, delivered };
});

describe("bootstrap and recovery with the server's login", () => {
  itWithGateway.for([
    { seedKeyHash: null, what: "a new key" },
    { seedKeyHash: createKey().keyHash, what: "a seed key" }
  ])(
    "refuses to make $what the first owner, and writes and delivers nothing",
    async ({ seedKeyHash }, { database: { db }, prepared: { deliver, delivered }, server }) => {
      await expect(bootstrapOwner({ db: server.db, deliver, seedKeyHash })).rejects.toMatchObject(refused);

      expect(delivered).toStrictEqual([]);
      const written = await gatewayTables(db)
        .selectNoFrom((eb) => [
          array(eb.selectFrom("keys").select("id")).as("keyIds"),
          array(eb.selectFrom("instance_owner").select("subject")).as("owners")
        ])
        .executeTakeFirstOrThrow();

      expect(written).toStrictEqual({ keyIds: [], owners: [] });
    }
  );

  itWithGateway(
    "refuses both on an instance that has an owner, and changes and delivers nothing",
    async ({ database: { db }, prepared: { deliver, delivered }, server }) => {
      expect(await bootstrapOwner({ db, deliver, seedKeyHash: null })).toMatchObject({ outcome: "minted" });
      const read = async () =>
        gatewayTables(db)
          .selectNoFrom((eb) => [
            jsonArrayFrom(eb.selectFrom("keys").select(["id", "revoked_at as revokedAt"]).orderBy("id")).as("keys"),
            array(eb.selectFrom("instance_owner").select("subject")).as("owners")
          ])
          .executeTakeFirstOrThrow();
      const before = await read();
      delivered.length = 0;

      await expect(bootstrapOwner({ db: server.db, deliver, seedKeyHash: null })).rejects.toMatchObject(refused);
      await expect(recoverOwner({ composition, db: server.db, deliver, revokeOthers: true })).rejects.toMatchObject(
        refused
      );

      expect(delivered).toStrictEqual([]);
      expect(await read()).toStrictEqual(before);
    }
  );
});
