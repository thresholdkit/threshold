# @thresholdkit/setup

Prepares a PostgreSQL database for a Threshold instance: the logins, the database, the migrations, the rights of the server's login and the first owner. [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md) then starts on it.

**Status:** pre-1.0 and not published to npm. APIs can change before 1.0.

## Run it

Without code, for the Community Edition, which has no modules and no tenants:

```sh
npx @thresholdkit/setup@<version>
```

`vpx` and `pnpm dlx` run it the same way. **Always write the version, the one of the server that uses the database:** a newer setup migrates the database past what that server knows. The command is `threshold-setup` once the package is installed. In this repository, `vp run setup` runs the same setup from its source.

## Run it for your composition

The setup prepares a PostgreSQL server, 15 or later, for a composition. A composition of your own gets an entry of its own, with `vp add @thresholdkit/setup@<version>`:

```ts
import { defineComposition, defineTenancy, instanceOnly } from "@thresholdkit/gateway";
import { runSetupCommand } from "@thresholdkit/setup";
import { z } from "zod";

const composition = defineComposition({
  modules: [],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});

process.exitCode = await runSetupCommand({ composition });
```

`runSetupCommand` works with the environment and the terminal of the process, and with `.env` and `owner.key` in its current directory. It returns the exit code: `0` when it is done, or when you do not agree to what it shows, `1` when it refuses, after printing each problem with the name of its setting, and `130` after Ctrl+C.

On a terminal, when no setting says where the database is, the setup asks for the whole connection. A setting of the connection that is set all the same, such as `DATABASE_NAME`, is named, and nothing is asked. Otherwise it asks for:

- the administrator's host, port, name and password, of a login that may create logins and databases,
- the name of the database, `threshold` unless you give another,
- the two [logins](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#protect-the-gateway-tables) and their passwords: the one that owns the tables, `threshold_owner`, and the one that the server uses, `threshold_server`. Leave the password of a new login empty to have one generated. For a login that exists, give its password; the setup never changes such a login. With statement logging on, PostgreSQL writes the password of a login that the setup creates to its log. With one name for both, row level security does not protect the server.

It shows what it is about to do and waits for your yes. Then it creates the logins and the database that are missing, writes the [settings](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#settings) to `.env`, migrates, gives the server's login its rights and writes the key of the first owner to `owner.key`. It prints no password and no key. Both files are readable only by you. It replaces neither, so keep both out of version control.

Run it again after an upgrade: it finds the settings in `.env`, asks nothing, migrates and gives the rights anew.

For a host that is not this machine, the setup also asks whether to encrypt the connections, and then writes `sslmode=require` into the URLs of `.env`, which checks the certificate and the host name. It takes a host name or an IP address, not a socket path.

The server's login gets the right to read and write the tables of every [track](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#concepts) of the composition, the ones of your modules included, and to read the migration ledger. A track whose migrations only write rows creates no schema and needs no right of its own.

## Without a terminal, or with your own settings

When `DATABASE_URL`, `DATABASE_MAINTENANCE_URL` or `DATABASE_HOST` is set, in the environment or in `.env`, or when there is no terminal, the setup asks for nothing. The environment and `.env` are [merged](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#how-sources-merge), the environment first. Before it connects, it says where it connects and which setting gave the password. That line, and every message about the connection, names where each setting came from, such as `DATABASE_URL (from the environment)`. On a terminal, an address that the environment gives and `.env` does not is shown first, and nothing changes until you say yes. The setup creates no login and no database: it migrates, gives the login of `DATABASE_URL` its rights and creates the first owner, and it names what is missing. A container runs it this way. With two logins that exist and own nothing else, in this repository:

```sh
export DATABASE_URL=postgres://threshold_server@localhost:5432/threshold DATABASE_PASSWORD=...
export DATABASE_MAINTENANCE_URL=postgres://threshold_owner@localhost:5432/threshold DATABASE_MAINTENANCE_PASSWORD=...
vp run setup
```

## From your own code

`setupInstance` is the part that asks nothing and creates no login, for a script or a test that has a database already. It migrates, gives the server's login its rights and creates the first owner:

```ts
const result = await setupInstance({ composition, db, keyFile, report, serverLogin });
```

`db` is a Kysely instance that logs in as the owner of the tables, `keyFile` the path for the first owner's key, `report` takes one line for each thing done, and `serverLogin` is the name of the server's login, or `undefined` when the server logs in as the owner. It returns `{ ok: true }`, or `{ ok: false, problem }`. It asks nothing on a terminal.
