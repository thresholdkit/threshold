// Only a server shows that Postgres refuses the server's login what has to see every row, before anything changes.
import { expect, describe } from "vite-plus/test";

import { gatewayTables } from "../database/gatewayTables";
import { createItWithServer } from "../database/itWithServer.testUtils";
import { createKey } from "../identity/keyFormat";
import { bootstrapOwner } from "./bootstrapOwner";
import { recoverOwner } from "./recoverOwner";

const composition = { modules: [], structure: { scopeKinds: ["instance"] } };
const refused = { code: "42501" };

const itWithGateway = createItWithServer(async () => {
  const delivered: string[] = [];
  const deliver = async (plaintext: string) => {
    delivered.push(plaintext);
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
      expect(await gatewayTables(db).selectFrom("keys").select("id").execute()).toStrictEqual([]);
      expect(await gatewayTables(db).selectFrom("instance_owner").select("subject").execute()).toStrictEqual([]);
    }
  );

  itWithGateway(
    "refuses both on an instance that has an owner, and changes and delivers nothing",
    async ({ database: { db }, prepared: { deliver, delivered }, server }) => {
      expect(await bootstrapOwner({ db, deliver, seedKeyHash: null })).toMatchObject({ outcome: "minted" });
      const read = async () => ({
        keys: await gatewayTables(db).selectFrom("keys").select(["id", "revoked_at as revokedAt"]).execute(),
        owners: await gatewayTables(db).selectFrom("instance_owner").select("subject").execute()
      });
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
