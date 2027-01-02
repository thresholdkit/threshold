// The check of the login that serves requests, on PostgreSQL: what a start finds that keeps row level security from
// holding it, or lets it update more than the tracks list, and that a refusal leaves no owner. It runs on the oldest and
// the newest PostgreSQL, whose role memberships differ.
import { loginPolicies, ownerPolicies } from "@thresholdkit/boot";
import { GATEWAY_SCHEMA } from "@thresholdkit/gateway";
import { LEDGER_SCHEMA } from "@thresholdkit/postgres";
import { schemaExists, type TestDatabase, withServerLogin } from "@thresholdkit/postgres-testkit";
import { settingNames } from "@thresholdkit/settings";
import { readdir } from "node:fs/promises";
import { afterAll, assert, beforeAll, describe, expect, vi } from "vite-plus/test";

import {
  addMember,
  addMemberWith,
  allowSchemaCreation,
  giveTable,
  grantUpdate,
  grantUpdateToPublic,
  letBypassRls,
  makeSuperuser,
  partitionedByList,
  stopInheriting
} from "./expressions/loginRights.testUtils";
import { LIBRARY_SCHEMA, libraryWith } from "./library.testUtils";
import {
  type Connection,
  itWithStart,
  madeBy,
  resetExitCodeAfterEach,
  type Start,
  variablesOf
} from "./startServer.testUtils";

const SUPERUSER_LINE =
  "Warning: DATABASE_URL, DATABASE_PASSWORD: the server's login is a superuser, so row level security does not protect it: login_is_superuser";
const BYPASSES_LINE =
  "Warning: DATABASE_URL, DATABASE_PASSWORD: the server's login has BYPASSRLS, so row level security does not protect it: login_bypasses_rls";
const OWNS_LINE =
  "Warning: DATABASE_URL, DATABASE_PASSWORD: the server's login owns tables of the app, or may act as their owner, so row level security does not protect it: login_owns_tables";
const BECOMES_SUPERUSER_LINE =
  "Warning: DATABASE_URL, DATABASE_PASSWORD: the server's login may switch to a superuser role, so row level security does not protect it: login_can_become_superuser";
const BECOMES_BYPASSING_LINE =
  "Warning: DATABASE_URL, DATABASE_PASSWORD: the server's login may switch to a role with BYPASSRLS, so row level security does not protect it: login_can_bypass_rls";
const SUPERUSER_REFUSAL =
  "DATABASE_URL, DATABASE_PASSWORD: the server's login is a superuser, so row level security does not protect it: login_is_superuser";
const BYPASSES_REFUSAL =
  "DATABASE_URL, DATABASE_PASSWORD: the server's login has BYPASSRLS, so row level security does not protect it: login_bypasses_rls";
const OWNS_REFUSAL =
  "DATABASE_URL, DATABASE_PASSWORD: the server's login owns tables of the app, or may act as their owner, so row level security does not protect it: login_owns_tables";
const WIDER_LINE =
  "Warning: DATABASE_URL, DATABASE_PASSWORD: the server's login may update columns that a track does not let it update: login_updates_unlisted_columns";
const WIDER_REFUSAL =
  "DATABASE_URL, DATABASE_PASSWORD: the server's login may update columns that a track does not let it update: login_updates_unlisted_columns";
const WRONG_PASSWORD = "not-to-be-printed";
// Nothing listens there.
const SILENT_PORT = 1;
const MISSING_LOGIN = "nobody_here";
const CONNECTION_VARIABLES = ["HOST", "PORT", "USER", "PASSWORD"];
const NEWEST_TIMEOUT_MS = 60_000;
const nothing = { files: [], keys: 0, owners: 0 };

// A second login that owns nothing yet, for the server's login to be a member of.
const itWithOtherLogin = itWithStart.extend<{ otherLogin: Connection }>({
  otherLogin: async ({ database }, use) =>
    withServerLogin({ database, schemas: [], work: async ({ connection }) => use(connection) })
});

// And a third, for a chain of memberships.
const itWithTwoLogins = itWithOtherLogin.extend<{ ownerLogin: Connection }>({
  ownerLogin: async ({ database }, use) =>
    withServerLogin({ database, schemas: [], work: async ({ connection }) => use(connection) })
});

const giveKeys = async ({ database, role }: { database: TestDatabase; role: string }) => {
  await giveTable({ role, schema: GATEWAY_SCHEMA, table: "keys" }).execute(database.db);
};

const letBypass = async ({ database, role }: { database: TestDatabase; role: string }) => {
  await letBypassRls({ role }).execute(database.db);
};

// The lines about the server's login.
const loginLines = (output: () => string) =>
  output()
    .split("\n")
    .filter((line) => line.startsWith("Warning: DATABASE_URL"));

// Migrates the database and gives the server's login its rights, and leaves the instance without an owner.
const prepare = async ({
  database,
  serverLogin,
  start
}: {
  database: TestDatabase;
  serverLogin: Connection;
  start: Start;
}) => {
  const variables = variablesOf({ maintenance: database.connection, server: serverLogin });
  await start({ ownerPolicy: ownerPolicies.setupOnly, variables });
  process.exitCode = undefined;

  return variables;
};

resetExitCodeAfterEach();

// Points the test databases of a block at the newest PostgreSQL.
const useNewestPostgres = () => {
  beforeAll(() => {
    for (const name of CONNECTION_VARIABLES) {
      const value = process.env[`INTEGRATION_POSTGRES_NEWEST_${name}`];
      assert(value !== undefined, "the newest PostgreSQL of the integration tests is not there");
      vi.stubEnv(`INTEGRATION_POSTGRES_${name}`, value);
    }
  }, NEWEST_TIMEOUT_MS);
  afterAll(() => {
    vi.unstubAllEnvs();
  });
};

const titleOnly = { updatableColumns: { books: ["title"] } };

// Migrates the library and gives the server's login its rights, and leaves the instance without an owner.
const prepareLibrary = async ({
  database,
  library,
  serverLogin,
  start
}: {
  database: TestDatabase;
  library: Parameters<typeof libraryWith>[0];
  serverLogin: Connection;
  start: Start;
}) => {
  const variables = variablesOf({ maintenance: database.connection, server: serverLogin });
  await start({ app: libraryWith(library), ownerPolicy: ownerPolicies.setupOnly, variables });
  process.exitCode = undefined;

  return { checking: { ...variables, [settingNames.autoMigrate]: "false" }, migrating: variables };
};

const booksOfTheLibrary = { schema: LIBRARY_SCHEMA, table: "books" };

type Widening = { database: TestDatabase; otherLogin: Connection; serverLogin: Connection };

const widenings = [
  {
    columns: ["title"],
    what: "a grant on the whole table",
    widen: async ({ database, serverLogin }: Widening) =>
      grantUpdate({ ...booksOfTheLibrary, role: serverLogin.user }).execute(database.db)
  },
  {
    columns: ["title"],
    what: "a grant on one more column",
    widen: async ({ database, serverLogin }: Widening) =>
      grantUpdate({ ...booksOfTheLibrary, columns: ["note"], role: serverLogin.user }).execute(database.db)
  },
  {
    columns: ["title"],
    what: "a grant to public",
    widen: async ({ database }: Widening) =>
      grantUpdateToPublic({ ...booksOfTheLibrary, column: "note" }).execute(database.db)
  },
  {
    columns: ["title"],
    what: "a role that it may switch to and does not inherit from",
    widen: async ({ database, otherLogin, serverLogin }: Widening) => {
      await grantUpdate({ ...booksOfTheLibrary, columns: ["note"], role: otherLogin.user }).execute(database.db);
      await stopInheriting({ role: serverLogin.user }).execute(database.db);
      await addMember({ member: serverLogin.user, role: otherLogin.user }).execute(database.db);
    }
  },
  {
    columns: [],
    what: "a grant on one column of a table with an empty list",
    widen: async ({ database, serverLogin }: Widening) =>
      grantUpdate({ ...booksOfTheLibrary, columns: ["title"], role: serverLogin.user }).execute(database.db)
  }
];

const describeUnlistedColumns = () => {
  describe("a login of the server that may update what a track does not list", () => {
    itWithOtherLogin.for(widenings)(
      "is warned about, and starts, after $what",
      async ({ columns, widen }, { database, otherLogin, serverLogin, start }) => {
        const library = { updatableColumns: { books: columns } };
        const { checking } = await prepareLibrary({ database, library, serverLogin, start });
        await widen({ database, otherLogin, serverLogin });

        const { output, server } = await start({ app: libraryWith(library), variables: checking });

        expect(server, output()).toBeDefined();
        expect(loginLines(output)).toStrictEqual([WIDER_LINE]);
      }
    );

    itWithStart(
      "is refused, with no owner, until a migrating start takes the grant back",
      async ({ database, directory, serverLogin, start }) => {
        const app = libraryWith(titleOnly);
        const { checking, migrating } = await prepareLibrary({ database, library: titleOnly, serverLogin, start });
        await grantUpdate({ ...booksOfTheLibrary, role: serverLogin.user }).execute(database.db);

        const refused = await start({ app, loginPolicy: loginPolicies.refuse, variables: checking });

        expect(refused.server).toBeUndefined();
        expect(process.exitCode).toBe(1);
        expect(refused.output().split("\n")).toContain(WIDER_REFUSAL);
        expect(await madeBy({ db: database.db, directory })).toStrictEqual(nothing);

        const narrowed = await start({ app, loginPolicy: loginPolicies.refuse, variables: migrating });

        expect(narrowed.server, narrowed.output()).toBeDefined();
        expect(loginLines(narrowed.output)).toStrictEqual([]);
      }
    );
  });

  describe("nothing about unlisted columns", () => {
    itWithStart.for([
      { checked: titleOnly, given: titleOnly, what: "the rights are as listed, beside a table not listed" },
      {
        checked: { updatableColumns: { books: [] } },
        given: { updatableColumns: { books: [] } },
        what: "a table with an empty list can be updated nowhere"
      },
      {
        checked: { updatableColumns: { magazines: [] } },
        given: {},
        what: "the listed table is not there"
      }
    ])("is said when $what", async ({ checked, given }, { database, serverLogin, start }) => {
      const { checking } = await prepareLibrary({ database, library: given, serverLogin, start });

      const { output, server } = await start({
        app: libraryWith(checked),
        loginPolicy: loginPolicies.refuse,
        variables: checking
      });

      expect(server, output()).toBeDefined();
      expect(loginLines(output)).toStrictEqual([]);
    });

    itWithStart("is said to a login that owns the tables", async ({ database, serverLogin, start }) => {
      await allowSchemaCreation({ database: database.connection.database, role: serverLogin.user }).execute(
        database.db
      );

      const { output } = await start({ app: libraryWith(titleOnly), variables: variablesOf({ server: serverLogin }) });

      expect(loginLines(output)).toStrictEqual([OWNS_LINE]);
    });

    itWithStart("is said to a superuser", async ({ database, serverLogin, start }) => {
      const { checking } = await prepareLibrary({ database, library: titleOnly, serverLogin, start });
      await makeSuperuser({ role: serverLogin.user }).execute(database.db);

      const { output } = await start({ app: libraryWith(titleOnly), variables: checking });

      expect(loginLines(output)).toStrictEqual([SUPERUSER_LINE]);
    });

    itWithOtherLogin(
      "is said for a superuser role that the login may switch to",
      async ({ database, otherLogin, serverLogin, start }) => {
        const { checking } = await prepareLibrary({ database, library: titleOnly, serverLogin, start });
        await makeSuperuser({ role: otherLogin.user }).execute(database.db);
        await addMember({ member: serverLogin.user, role: otherLogin.user }).execute(database.db);

        const { output } = await start({ app: libraryWith(titleOnly), variables: checking });

        expect(loginLines(output)).toStrictEqual([BECOMES_SUPERUSER_LINE]);
      }
    );

    itWithStart.for(["true", "false"])(
      "is said on a newer database, which allows more, with AUTO_MIGRATE=%s",
      async (autoMigrate, { database, serverLogin, start }) => {
        const newer = { newer: true, updatableColumns: { books: ["title", "note"] } };
        const { migrating } = await prepareLibrary({ database, library: newer, serverLogin, start });

        const { output, server } = await start({
          app: libraryWith(titleOnly),
          loginPolicy: loginPolicies.refuse,
          variables: { ...migrating, [settingNames.autoMigrate]: autoMigrate }
        });

        expect(server, output()).toBeDefined();
        expect(loginLines(output)).toStrictEqual([]);
      }
    );
  });
};

const describeLoginCheck = () => {
  describe("a login of the server with nothing to find", () => {
    itWithStart(
      "starts where a finding would refuse it, and nothing is said of it",
      async ({ database, serverLogin, start }) => {
        const variables = variablesOf({ maintenance: database.connection, server: serverLogin });

        const { output, server } = await start({ loginPolicy: loginPolicies.refuse, variables });

        expect(server, output()).toBeDefined();
        expect(loginLines(output)).toStrictEqual([]);
      }
    );

    itWithStart("may own a table of a schema that is not the app's", async ({ database, serverLogin, start }) => {
      const variables = await prepare({ database, serverLogin, start });
      await database.db.schema.createSchema(LIBRARY_SCHEMA).execute();
      await database.db.schema.withSchema(LIBRARY_SCHEMA).createTable("books").addColumn("title", "text").execute();
      await giveTable({ role: serverLogin.user, schema: LIBRARY_SCHEMA, table: "books" }).execute(database.db);

      const { output, server } = await start({ loginPolicy: loginPolicies.refuse, variables });

      expect(server, output()).toBeDefined();
    });
  });

  describe("a login of the server that row level security does not hold, where the start warns", () => {
    itWithStart("is the only login and owns the tables that it migrated", async ({ database, serverLogin, start }) => {
      await allowSchemaCreation({ database: database.connection.database, role: serverLogin.user }).execute(
        database.db
      );

      const { output, server } = await start({ variables: variablesOf({ server: serverLogin }) });

      expect(server, output()).toBeDefined();
      expect(loginLines(output)).toStrictEqual([OWNS_LINE]);
    });

    itWithStart("is a superuser, and is named as that only", async ({ database, serverLogin, start }) => {
      await makeSuperuser({ role: serverLogin.user }).execute(database.db);
      const variables = variablesOf({ maintenance: database.connection, server: serverLogin });

      const { output, server } = await start({ variables });

      expect(server, output()).toBeDefined();
      expect(loginLines(output)).toStrictEqual([SUPERUSER_LINE]);
    });

    itWithStart("has BYPASSRLS", async ({ database, serverLogin, start }) => {
      await letBypassRls({ role: serverLogin.user }).execute(database.db);
      const variables = variablesOf({ maintenance: database.connection, server: serverLogin });

      const { output, server } = await start({ variables });

      expect(server, output()).toBeDefined();
      expect(loginLines(output)).toStrictEqual([BYPASSES_LINE]);
    });

    itWithStart.for([
      { schema: GATEWAY_SCHEMA, table: "keys", what: "a track" },
      { schema: LEDGER_SCHEMA, table: "gateway_migrations", what: "the ledger" }
    ])("owns one table of $what", async ({ schema, table }, { database, serverLogin, start }) => {
      const variables = await prepare({ database, serverLogin, start });
      await giveTable({ role: serverLogin.user, schema, table }).execute(database.db);

      const { output, server } = await start({ variables });

      expect(server, output()).toBeDefined();
      expect(loginLines(output)).toStrictEqual([OWNS_LINE]);
    });

    itWithStart("owns a partitioned table", async ({ database, serverLogin, start }) => {
      const variables = await prepare({ database, serverLogin, start });
      await database.db.schema
        .withSchema(LEDGER_SCHEMA)
        .createTable("archive")
        .addColumn("region", "text")
        .modifyEnd(partitionedByList({ column: "region" }))
        .execute();
      await giveTable({ role: serverLogin.user, schema: LEDGER_SCHEMA, table: "archive" }).execute(database.db);

      const { output } = await start({ variables });

      expect(loginLines(output)).toStrictEqual([OWNS_LINE]);
    });

    itWithOtherLogin.for([
      { inherits: true, what: "and has its rights" },
      { inherits: false, what: "and has its rights only after it switches to it" }
    ])(
      "is a member of the role that owns a table, $what",
      async ({ inherits }, { database, otherLogin, serverLogin, start }) => {
        const variables = await prepare({ database, serverLogin, start });
        await giveTable({ role: otherLogin.user, schema: GATEWAY_SCHEMA, table: "keys" }).execute(database.db);

        if (!inherits) {
          await stopInheriting({ role: serverLogin.user }).execute(database.db);
        }

        await addMember({ member: serverLogin.user, role: otherLogin.user }).execute(database.db);

        const { output, server } = await start({ variables });

        expect(server, output()).toBeDefined();
        expect(loginLines(output)).toStrictEqual([OWNS_LINE]);
      }
    );

    itWithOtherLogin.for([
      { attribute: makeSuperuser, line: BECOMES_SUPERUSER_LINE, what: "that is a superuser" },
      { attribute: letBypassRls, line: BECOMES_BYPASSING_LINE, what: "with BYPASSRLS" }
    ])("is a member of a role $what", async ({ attribute, line }, { database, otherLogin, serverLogin, start }) => {
      await attribute({ role: otherLogin.user }).execute(database.db);
      await addMember({ member: serverLogin.user, role: otherLogin.user }).execute(database.db);
      const variables = variablesOf({ maintenance: database.connection, server: serverLogin });

      const { output, server } = await start({ variables });

      expect(server, output()).toBeDefined();
      expect(loginLines(output)).toStrictEqual([line]);
    });

    itWithStart("has BYPASSRLS and owns a table, and is told both", async ({ database, serverLogin, start }) => {
      const variables = await prepare({ database, serverLogin, start });
      await letBypassRls({ role: serverLogin.user }).execute(database.db);
      await giveTable({ role: serverLogin.user, schema: GATEWAY_SCHEMA, table: "keys" }).execute(database.db);

      const { output } = await start({ variables });

      expect(loginLines(output)).toStrictEqual([BYPASSES_LINE, OWNS_LINE]);
    });

    itWithStart("is found by a start that does not migrate", async ({ database, serverLogin, start }) => {
      const variables = variablesOf({ server: database.connection });
      await start({ variables });
      await makeSuperuser({ role: serverLogin.user }).execute(database.db);

      const { output, server } = await start({
        variables: { ...variablesOf({ server: serverLogin }), [settingNames.autoMigrate]: "false" }
      });

      expect(server, output()).toBeDefined();
      expect(loginLines(output)).toStrictEqual([SUPERUSER_LINE]);
    });
  });

  describe("a login of the server that row level security does not hold, where the start refuses", () => {
    itWithStart("leaves no owner, no key and no file, and nothing listens", async ({ database, directory, start }) => {
      const variables = variablesOf({ server: database.connection });

      const { output, server } = await start({ loginPolicy: loginPolicies.refuse, variables });

      expect(server).toBeUndefined();
      expect(process.exitCode).toBe(1);
      expect(output()).toContain(SUPERUSER_REFUSAL);
      expect(output()).not.toContain("Listening");
      expect(await madeBy({ db: database.db, directory })).toStrictEqual(nothing);
    });

    itWithStart("is told every finding", async ({ database, serverLogin, start }) => {
      const variables = await prepare({ database, serverLogin, start });
      await letBypassRls({ role: serverLogin.user }).execute(database.db);
      await giveTable({ role: serverLogin.user, schema: GATEWAY_SCHEMA, table: "keys" }).execute(database.db);

      const { output, server } = await start({ loginPolicy: loginPolicies.refuse, variables });

      expect(server).toBeUndefined();
      expect(
        output()
          .split("\n")
          .filter((line) => line.startsWith("DATABASE_URL"))
      ).toStrictEqual([BYPASSES_REFUSAL, OWNS_REFUSAL]);
    });
  });

  describe("a login of the server that cannot connect", () => {
    itWithStart(
      "is refused by the names of its settings, and no owner is created",
      async ({ database, directory, serverLogin, start }) => {
        const variables = variablesOf({
          maintenance: database.connection,
          server: { ...serverLogin, password: WRONG_PASSWORD }
        });

        const { output, server } = await start({ variables });

        expect(server).toBeUndefined();
        expect(process.exitCode).toBe(1);
        expect(output()).toContain("DATABASE_URL, DATABASE_PASSWORD: cannot connect: the password was refused (28P01)");
        assert(!output().includes(WRONG_PASSWORD), "the password was printed");
        expect(await madeBy({ db: database.db, directory })).toStrictEqual(nothing);
      }
    );

    itWithStart.for([
      {
        line: "DATABASE_URL, DATABASE_PASSWORD: cannot connect: nothing answers at that host and port (ECONNREFUSED)",
        override: { port: SILENT_PORT },
        what: "at another port, where nothing answers"
      },
      {
        line: "DATABASE_URL, DATABASE_PASSWORD: cannot connect: the password was refused (28P01)",
        override: { password: WRONG_PASSWORD },
        what: "with another password, which is wrong"
      }
    ])(
      "is tried $what, though it is the login that migrates",
      async ({ line, override }, { database, directory, serverLogin, start }) => {
        await allowSchemaCreation({ database: database.connection.database, role: serverLogin.user }).execute(
          database.db
        );
        const variables = variablesOf({ maintenance: serverLogin, server: { ...serverLogin, ...override } });

        const { output, server } = await start({ variables });

        expect(server).toBeUndefined();
        expect(process.exitCode).toBe(1);
        expect(output()).toContain(line);
        assert(!output().includes(serverLogin.password), "the password was printed");
        assert(!output().includes(WRONG_PASSWORD), "the wrong password was printed");
        expect(await madeBy({ db: database.db, directory })).toStrictEqual(nothing);
      }
    );

    itWithStart(
      "is named, with what to do, when there is no such login",
      async ({ database, directory, serverLogin, start }) => {
        const variables = variablesOf({
          maintenance: database.connection,
          server: { ...serverLogin, user: MISSING_LOGIN }
        });

        const { output, server } = await start({ variables });

        expect(server).toBeUndefined();
        expect(process.exitCode).toBe(1);
        expect(output()).toBe(
          "DATABASE_URL, DATABASE_PASSWORD: the login nobody_here does not exist. Create it and give it a password."
        );
        expect(await schemaExists({ db: database.db, schema: GATEWAY_SCHEMA })).toBe(false);
        expect(await readdir(directory)).toStrictEqual([]);
      }
    );

    itWithStart(
      "is refused by a start that does not migrate when there is no such login, and no owner is made",
      async ({ database, directory, serverLogin, start }) => {
        await prepare({ database, serverLogin, start });
        const variables = {
          ...variablesOf({ server: { ...serverLogin, user: MISSING_LOGIN } }),
          [settingNames.autoMigrate]: "false"
        };

        const { output, server } = await start({ variables });

        expect(server).toBeUndefined();
        expect(process.exitCode).toBe(1);
        expect(output()).toContain("DATABASE_URL, DATABASE_PASSWORD: cannot connect: the password was refused (28P01)");
        expect(await madeBy({ db: database.db, directory })).toStrictEqual(nothing);
      }
    );
  });

  describe("what is printed about the server's login", () => {
    itWithStart.for([
      { loginPolicy: loginPolicies.warn, what: "a warning" },
      { loginPolicy: loginPolicies.refuse, what: "a refusal" }
    ])("has no password in $what", async ({ loginPolicy }, { database, serverLogin, start }) => {
      await letBypassRls({ role: serverLogin.user }).execute(database.db);
      const variables = variablesOf({ maintenance: database.connection, server: serverLogin });

      const { output } = await start({ loginPolicy, variables });

      expect(output()).toContain("login_bypasses_rls");
      expect(output()).not.toContain(serverLogin.password);
    });
  });
};

describe("on the oldest PostgreSQL", () => {
  describeLoginCheck();
  describeUnlistedColumns();
});

describe("on the newest PostgreSQL", () => {
  useNewestPostgres();
  describeLoginCheck();
  describeUnlistedColumns();

  describe("memberships that grant one of inheriting and switching", () => {
    // The server's login may switch to a role that inherits the owner of a table.
    const grantThroughRole = async ({
      database,
      otherLogin,
      ownerLogin,
      serverLogin,
      start
    }: {
      database: TestDatabase;
      otherLogin: Connection;
      ownerLogin: Connection;
      serverLogin: Connection;
      start: Start;
    }) => {
      const variables = await prepare({ database, serverLogin, start });
      await giveTable({ role: ownerLogin.user, schema: GATEWAY_SCHEMA, table: "keys" }).execute(database.db);
      const toOwner = { inherit: true, member: otherLogin.user, role: ownerLogin.user, set: false };
      await addMemberWith(toOwner).execute(database.db);
      const toOther = { inherit: false, member: serverLogin.user, role: otherLogin.user, set: true };
      await addMemberWith(toOther).execute(database.db);

      return variables;
    };

    itWithTwoLogins(
      "warns, and starts, for a role that it may switch to, which inherits the owner",
      async ({ database, otherLogin, ownerLogin, serverLogin, start }) => {
        const variables = await grantThroughRole({ database, otherLogin, ownerLogin, serverLogin, start });

        const { output, server } = await start({ loginPolicy: loginPolicies.warn, variables });

        expect(server).toBeDefined();
        expect(output().split("\n")).toContain(OWNS_LINE);
      }
    );

    itWithTwoLogins(
      "is refused, and does not start, for a role that it may switch to, which inherits the owner",
      async ({ database, otherLogin, ownerLogin, serverLogin, start }) => {
        const variables = await grantThroughRole({ database, otherLogin, ownerLogin, serverLogin, start });

        const { output, server } = await start({ loginPolicy: loginPolicies.refuse, variables });

        expect(server).toBeUndefined();
        expect(process.exitCode).toBe(1);
        expect(output().split("\n")).toContain(OWNS_REFUSAL);
      }
    );

    itWithOtherLogin.for([
      { inherit: false, prepareRole: giveKeys, what: "the owner of a table, neither inheriting nor switching" },
      { inherit: true, prepareRole: letBypass, what: "a role with BYPASSRLS, inheriting without switching" }
    ])(
      "says nothing of a member of $what",
      async ({ inherit, prepareRole }, { database, otherLogin, serverLogin, start }) => {
        const variables = await prepare({ database, serverLogin, start });
        await prepareRole({ database, role: otherLogin.user });
        const membership = { inherit, member: serverLogin.user, role: otherLogin.user, set: false };
        await addMemberWith(membership).execute(database.db);

        const { output, server } = await start({ loginPolicy: loginPolicies.refuse, variables });

        expect(server, output()).toBeDefined();
      }
    );
  });
});
