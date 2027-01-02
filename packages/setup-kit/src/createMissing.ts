import type { MaintenanceDb } from "@thresholdkit/postgres";

import { type FailureOutput, nook, ok, type SuccessOutput, unique, type ReadonlyList } from "@thresholdkit/utilities";

import { createDatabase, createLoginRole, dropDatabase, dropRole, grantRole, revokeRole } from "./expressions/roles";
import { mayGiveDatabaseTo } from "./roleCatalog";

export type Login = { exists: boolean; name: string; password: string };

export type MissingParts = {
  // The login of the administrator, when it is not a superuser.
  administrator: string | undefined;
  database: { exists: boolean; name: string };
  owner: Login;
  server: Login;
};

// `leftBehind` names what was created and could not be dropped again.
export type Creation = SuccessOutput | FailureOutput<{ cause: unknown; leftBehind: ReadonlyList<string> }>;

// Creates the logins and the database that are missing, then writes the settings, which hold the passwords that were
// generated. When a step fails, it drops what it created, so no password is lost and the setup can run again.
export const createMissing = async ({
  db,
  parts: { administrator, database, owner, server },
  report,
  writeSettings
}: {
  db: MaintenanceDb;
  parts: MissingParts;
  report: (line: string) => void;
  writeSettings: () => Promise<SuccessOutput | FailureOutput<{ cause: unknown }>>;
}): Promise<Creation> => {
  const undo: { drop: () => Promise<unknown>; what: string }[] = [];
  const undoCreated = async (cause: unknown) => {
    const leftBehind: string[] = [];

    for (const { drop, what } of undo) {
      try {
        await drop();
      } catch {
        leftBehind.push(what);
      }
    }

    return nook({ cause, leftBehind });
  };

  try {
    for (const { exists, name, password } of unique([owner, server])) {
      if (!exists) {
        await createLoginRole({ login: name, password }).execute(db);
        undo.unshift({ drop: async () => dropRole(name).execute(db), what: `the login ${name}` });
        report(`Created the login ${name}.`);
      }
    }

    if (!database.exists) {
      // Giving a role a database takes a membership in it. A superuser needs none.
      if (
        administrator !== undefined &&
        administrator !== owner.name &&
        !(await mayGiveDatabaseTo({ db, role: owner.name }))
      ) {
        await grantRole({ role: owner.name, to: administrator }).execute(db);
        undo.unshift({
          drop: async () => revokeRole({ from: administrator, role: owner.name }).execute(db),
          what: `the membership of ${administrator} in ${owner.name}`
        });
      }

      await createDatabase({ name: database.name, owner: owner.name }).execute(db);
      undo.unshift({
        drop: async () => dropDatabase(database.name).execute(db),
        what: `the database ${database.name}`
      });
      report(`Created the database ${database.name}.`);
    }

    const written = await writeSettings();

    return written.ok ? ok() : await undoCreated(written.cause);
  } catch (error) {
    return undoCreated(error);
  }
};
