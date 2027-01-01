# @thresholdkit/setup-kit

The parts of a Threshold setup. It prepares a PostgreSQL database for an instance of a composition: the logins, the database, the migrations, the rights of the server's login, the boot checks of the modules and the first owner. [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md) then starts on it. It knows no composition: the caller passes one.

For the Community Edition there is a command ready to run, [`@thresholdkit/setup`](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md).

**Status:** pre-1.0. APIs can change before 1.0.

## A command for your composition

A composition of your own gets its command from a bin of a few lines. Add the kit with `vp add @thresholdkit/setup-kit@<version>`, **the version of the server that uses the database:** a newer setup migrates the database past what that server knows.

```ts
#!/usr/bin/env node
import { defineComposition, defineTenancy, instanceOnly } from "@thresholdkit/gateway";
import { ownerPolicies, runSetupCommand } from "@thresholdkit/setup-kit";
import { z } from "zod";

await runSetupCommand({
  composition: defineComposition({
    modules: [],
    structure: instanceOnly,
    tenancy: defineTenancy({ schema: z.null() })
  }),
  name: "your-setup",
  ownerPolicy: ownerPolicies.onStart
});
```

Build it and name it in the `bin` of your `package.json`, and give `name` the same name, which the help shows. `runSetupCommand` works with the arguments, the environment and the terminal of the process, and with `.env` and `owner.key` in its current directory. The exit code of the process is `0` when it is done, or when you do not agree to what it shows, `1` when it refuses, after printing each problem with the name of its setting, and `130` after Ctrl+C.

The setup prepares a PostgreSQL server, 15 or later.

On a terminal and without arguments, when no setting says where the database is, the setup asks for the whole connection. A setting of the connection that is set all the same, such as `DATABASE_NAME`, is named, and nothing is asked. Otherwise it asks for:

- the administrator's host, port, name and password, of a login that may create logins and databases,
- the name of the database, `threshold` unless you give another,
- the two [logins](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#protect-the-gateway-tables) and their passwords: the one that owns the tables, `threshold_owner`, and the one that the server uses, `threshold_server`. Leave the password of a new login empty to have one generated. For a login that exists, give its password; the setup never changes such a login. With statement logging on, PostgreSQL writes the password of a login that the setup creates to its log. With one name for both, row level security does not protect the server.

It shows what it is about to do and waits for your yes. Then it creates the logins and the database that are missing, writes the [settings](https://github.com/thresholdkit/threshold/blob/main/packages/settings/README.md#settings) to `.env`, migrates, gives the server's login its rights and [creates the first owner](#the-first-owner). It prints no password and no key. Both files are readable only by you. It replaces neither, so keep both out of version control.

## The first owner

`ownerPolicy` is the one that your [server](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#the-first-owner) states, and has no default. With `ownerPolicies.onStart` the setup writes a new key to `owner.key`, unless `SEED_KEY_HASH` or `SEED_KEY_HASH_FILE` gives the [hash of your own key](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#make-a-seed-key): then that key is the owner, and no file is written. With `ownerPolicies.setupOnly` the setup takes a seed key only: without one it is refused with `seed_key_required` before anything changes, and it never makes a key. On an instance that has an owner it goes on with either policy, and warns about a seed key that is not the owner's.

## Running it again

Run it again after an upgrade: it finds the settings in `.env`, asks nothing, migrates and gives the rights anew.

For a host that is not this machine, the setup also asks whether to encrypt the connections, and then writes `sslmode=require` into the URLs of `.env`, which checks the certificate and the host name. It takes a host name or an IP address, not a socket path.

The server's login gets the right to read and write the tables of every [track](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#concepts) of the composition, the ones of your modules included, and to read the migration ledger. A track whose migrations only write rows creates no schema and needs no right of its own.

## Without a terminal, or with your own settings

With arguments, when `DATABASE_URL`, `DATABASE_MAINTENANCE_URL` or `DATABASE_HOST` is set, or when there is no terminal, the setup asks for nothing. The arguments, the environment and the file are [merged](https://github.com/thresholdkit/threshold/blob/main/packages/settings/README.md#how-sources-merge), in [this order](#arguments). Before it connects, it says where it connects and which setting gave the password. That line, and every message about the connection, names where each setting came from, such as `DATABASE_URL (from the environment)`. On a terminal, values that could go unnoticed are shown first, and nothing changes until you say yes: those that the environment gives and the file does not, and, beside arguments, those of `.env`. A `SEED_KEY_HASH` or `SEED_KEY_HASH_FILE` is one of these values too: it is named with its source, never with the hash. A file that `--env-file` names is not asked about. The server's and the maintenance connection name the same database: two names at one host and port are refused before anything changes, and only behind another host or port, such as a connection pooler, may they differ. The setup creates no login and no database: it migrates, gives the login of `DATABASE_URL` its rights and creates the first owner, and it names what is missing. A container runs it this way. With two logins that exist and own nothing else, in this repository:

```sh
export DATABASE_URL=postgres://threshold_server@localhost:5432/threshold DATABASE_PASSWORD=...
export DATABASE_MAINTENANCE_URL=postgres://threshold_owner@localhost:5432/threshold DATABASE_MAINTENANCE_PASSWORD=...
npx @thresholdkit/setup
```

## Arguments

Every setting of a connection is an argument too, and `SEED_KEY_HASH` and `SEED_KEY_HASH_FILE` are, `DATABASE_URL` as `--database-url`, written `--name=value` or `--name value`. `--env-file` names a file of settings that takes the place of `.env`; it must exist. `--help`, or `-h`, lists them all. An argument that the command does not have, a value without its name and a name without a value are refused.

A value comes from the first that gives it:

|     | With `--env-file`      | Without it                   |
| --- | ---------------------- | ---------------------------- |
| 1.  | An argument            | An argument                  |
| 2.  | The file that it names | The environment              |
| 3.  | The environment        | `.env`, which may be missing |

So a variable left over in a shell does not beat the file that you name.

A value `{env:NAME}` is the variable `NAME` of the file or the environment, in the order above, whatever it is called. A password is taken only that way, or from a file with `--database-password-file`, also a password inside a URL: the command line is visible to others. The same holds for the hash of a seed key, `--seed-key-hash={env:NAME}` or `--seed-key-hash-file`.

```sh
npx @thresholdkit/setup --env-file=.env.staging --database-name=threshold_staging
npx @thresholdkit/setup --database-url={env:APP_URL} --database-maintenance-url={env:OWNER_URL}
npx @thresholdkit/setup --database-host={env:DB_HOST} --database-name=threshold \
  --database-user=threshold_server --database-password-file=/run/secrets/server \
  --database-maintenance-user=threshold_owner --database-maintenance-password-file=/run/secrets/owner
```

bash and zsh pass `{env:NAME}` on as it is. In PowerShell, quote the argument: `'--database-host={env:DB_HOST}'`.

## From your own code

`setupInstance` is the part that asks nothing and creates no login, for a script or a test that has a database already. It migrates, gives the server's login its rights, runs the `bootCheck` of each module and creates the [first owner](#the-first-owner). A warning goes to `report`. A check that refuses stops it before there is an owner, after the warnings of the modules before it:

```ts
const result = await setupInstance({
  composition,
  db,
  keyFile,
  ownerPolicy: ownerPolicies.onStart,
  report,
  seedKeyHash: null,
  serverLogin
});
```

`db` is a Kysely instance that logs in as the owner of the tables, `keyFile` the path for a new key of the first owner, `seedKeyHash` the bytes of the hash of your own key or `null`, `report` takes one line for each thing done, and `serverLogin` is the name of the server's login, or `undefined` when the server logs in as the owner. It returns `{ ok: true }`, or `{ ok: false, problem }`. It asks nothing on a terminal.

## Tests

```sh
vp test --project setup-kit
vp run test:integration
```

The integration tests need Docker: they start their own PostgreSQL.

## Related packages

- [`setup`](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md) is the command of the Community Edition.
- [`boot`](https://github.com/thresholdkit/threshold/blob/main/packages/boot/README.md) holds the steps that the setup runs: migrations, the rights of the server's login, the boot checks and the first owner.
- [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md) starts on the database that the setup prepared, and reads the same settings.
- [`gateway`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md) declares the composition, and owns the keys, the roles and the first owner.
- [`postgres`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/README.md) runs the migrations of each track.

## License

[AGPL-3.0-only](./LICENSE)
