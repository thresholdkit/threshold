import type { MaintenanceDb } from "@thresholdkit/postgres";

import { checkOwnerKey, createDb, probe, hasOwner, type OwnerPolicy } from "@thresholdkit/boot";
import { type FailureOutput, type Nullable, nook, ok, type SuccessOutput } from "@thresholdkit/utilities";
import { randomBytes } from "node:crypto";

import type { Login, MissingParts } from "./createMissing";
import type { ServerAddress } from "./serverSettings";

import { databaseExists, loginExists, readLoginRights } from "./roleCatalog";
import { type SetupProblem, setupRefusals } from "./setupProblems";
import { type Administrator, loginKinds, type SetupPrompts } from "./setupPrompts";

// The database that every PostgreSQL server has, to connect to before there is one of our own.
export const ADMINISTRATION_DATABASE = "postgres";
const PASSWORD_BYTES = 24;

const rights = { database: "create a database", logins: "create logins" } as const;

export const connectAs = ({
  database,
  encrypted,
  host,
  password,
  port,
  user
}: Administrator & { database: string; encrypted: boolean }) =>
  createDb({
    // An encrypted connection checks the certificate and the host name, as `sslmode=require` does for the server.
    connection: { database, host, port, ssl: encrypted && { rejectUnauthorized: true }, user },
    password: async () => password
  });

type Refusable<Value extends object> = SuccessOutput<Value> | FailureOutput<{ problem: SetupProblem }>;

const refuse = (problem: SetupProblem) => nook({ problem });

// An existing login is never altered: its password is asked for and checked by connecting.
const askLogin = async ({
  address,
  db,
  name,
  prompts
}: {
  // Where an existing login is checked.
  address: ServerAddress & { database: string };
  db: MaintenanceDb;
  name: string;
  prompts: SetupPrompts;
}): Promise<Refusable<{ login: Login }>> => {
  const exists = await loginExists({ db, login: name });
  const answer = await prompts.loginPassword({ exists, login: name });

  if (!exists) {
    return ok({ login: { exists, name, password: answer || randomBytes(PASSWORD_BYTES).toString("base64url") } });
  }

  const asLogin = connectAs({ ...address, password: answer, user: name });

  try {
    const reached = await probe(asLogin);

    return reached.ok
      ? ok({ login: { exists, name, password: answer } })
      : refuse({ cause: reached.cause, code: setupRefusals.loginRefused, login: name });
  } finally {
    await asLogin.destroy();
  }
};

// Whether the instance that the setup is about to prepare is known to have an owner.
const hasOwnerAlready = async ({
  address,
  parts: { database, owner }
}: {
  address: ServerAddress;
  parts: Pick<MissingParts, "database" | "owner">;
}) => {
  if (!database.exists || !owner.exists) {
    return false;
  }

  const db = connectAs({ ...address, database: database.name, password: owner.password, user: owner.name });

  try {
    return await hasOwner(db);
  } finally {
    await db.destroy();
  }
};

// Asks what the settings will hold and checks that it can be done. Changes nothing. `db` logs in as the administrator.
export const askPlan = async ({
  address: { encrypted, host, port },
  administrator: user,
  db,
  keyFile,
  ownerPolicy,
  prompts,
  seedKeyHash
}: {
  address: ServerAddress;
  // The login of the administrator.
  administrator: string;
  db: MaintenanceDb;
  keyFile: string;
  ownerPolicy: OwnerPolicy;
  prompts: SetupPrompts;
  seedKeyHash: Nullable<Buffer>;
}): Promise<Refusable<{ parts: MissingParts }>> => {
  const name = await prompts.databaseName();
  const ownerName = await prompts.loginName(loginKinds.owner);
  const serverName = await prompts.loginName(loginKinds.server);
  const database = { exists: await databaseExists({ db, name }), name };
  const address = { database: database.exists ? name : ADMINISTRATION_DATABASE, encrypted, host, port };
  const owner = await askLogin({ address, db, name: ownerName, prompts });

  if (!owner.ok) {
    return owner;
  }

  const server = serverName === ownerName ? owner : await askLogin({ address, db, name: serverName, prompts });

  if (!server.ok) {
    return server;
  }

  const { createsDatabases, createsRoles, isSuperuser } = await readLoginRights({ db, login: user });

  if (!(isSuperuser || createsRoles || (owner.login.exists && server.login.exists))) {
    return refuse({ code: setupRefusals.rightMissing, login: user, right: rights.logins });
  }

  if (!(isSuperuser || createsDatabases || database.exists)) {
    return refuse({ code: setupRefusals.rightMissing, login: user, right: rights.database });
  }

  const parts = {
    administrator: isSuperuser ? undefined : user,
    database,
    owner: owner.login,
    server: server.login
  };

  const refusal = await checkOwnerKey({
    hasOwner: () => hasOwnerAlready({ address: { encrypted, host, port }, parts }),
    keyFile,
    ownerPolicy,
    seedKeyHash
  });

  if (refusal !== null) {
    return refuse(refusal === setupRefusals.keyFileInTheWay ? { code: refusal, keyFile } : { code: refusal });
  }

  return ok({ parts });
};
