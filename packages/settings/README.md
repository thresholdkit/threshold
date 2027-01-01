# @thresholdkit/settings

The settings and secrets of one Threshold instance. This package is responsible for:

- reading the settings of an instance and saying everything that is wrong with them,
- reading its secrets, and picking up a changed secret file.

It leaves the rest to others:

- [`server`](https://github.com/thresholdkit/threshold/tree/main/packages/server#readme): wires one instance from them.
- [`postgres`](https://github.com/thresholdkit/threshold/tree/main/packages/postgres#readme): connections, transactions and migrations.

**Status:** pre-1.0. APIs can change before 1.0.

## Read settings and secrets

```ts
import { readConfig, readSecrets, settingNames } from "@thresholdkit/settings";

const settings = readConfig(process.env);

if (!settings.ok) {
  settings.problems.forEach(({ message, setting }) => console.error(`${setting}: ${message}`));
  process.exit(1);
}

const read = await readSecrets({
  locations: { [settingNames.databasePassword]: settings.config.database.password },
  onReadError: ({ key, message }) => console.error(`${key}: ${message}`)
});

if (!read.ok) {
  read.missing.forEach(({ key, message, setting }) => console.error(`${key} from ${setting}: ${message}`));
  process.exit(1);
}
```

## Settings

`readConfig(sources)` takes a list of records of settings, the strongest first, and reads nothing else: pass it `[process.env]`, or your own objects. It returns either the configuration, with the setting and the source that gave each value of its connections, or the problems, each with the name of its setting and never with a value.

A server checks its own environment with `serverEnv`, the options of `createEnv` that are [in `server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#variables-of-the-environment). It reads the same settings by the same rules.

| Setting                                                               | Meaning                                                                                                                                                                                 | Default                    |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `DATABASE_URL`                                                        | The connection that serves requests                                                                                                                                                     | required, or its parts     |
| `DATABASE_HOST`, `DATABASE_NAME`, `DATABASE_USER`                     | Its host, database and login, as they are                                                                                                                                               |                            |
| `DATABASE_PORT`                                                       | Its port                                                                                                                                                                                | 5432                       |
| `DATABASE_SSLMODE`                                                    | Its [`sslmode`](#database-url)                                                                                                                                                          | not encrypted              |
| `DATABASE_PASSWORD`, `DATABASE_PASSWORD_FILE`                         | Its password                                                                                                                                                                            |                            |
| `DATABASE_MAINTENANCE_URL`                                            | The connection for work that spans the whole database                                                                                                                                   | the connection that serves |
| `DATABASE_MAINTENANCE_USER`                                           | The login of that connection                                                                                                                                                            | the login that serves      |
| `DATABASE_MAINTENANCE_PASSWORD`, `DATABASE_MAINTENANCE_PASSWORD_FILE` | Its password                                                                                                                                                                            |                            |
| `AUTO_MIGRATE`                                                        | `false` makes a [server's start](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#what-a-start-does-to-the-database) check the database and not migrate it | true                       |
| `API_DOCS`                                                            | `false` turns the [API document and its page](https://github.com/thresholdkit/threshold/blob/main/packages/docs/README.md) off                                                          | true                       |
| `DATABASE_POOL_SIZE`                                                  | Connections that serve requests, at least 7                                                                                                                                             | 10                         |
| `PORT`                                                                | The port to serve on                                                                                                                                                                    | 3000                       |
| `ROOT_KEY_PATH`                                                       | Where a [server's start](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#the-first-owner) writes the key of the first owner                               |                            |
| `SEED_KEY_HASH`, `SEED_KEY_HASH_FILE`                                 | The [hash of a key](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#make-a-seed-key) of your own for the first owner                                      |                            |

A connection is given as a URL, in parts, or both. With only one login for both connections, it owns the tables and serves requests, so row level security does not protect the gateway's tables. For [that protection](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#protect-the-gateway-tables), give the server a login that does not own the tables, and the maintenance connection the owner's. A maintenance login has a password of its own: it never takes the server's.

The two connections name the same database. A [server's start](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#what-a-start-does-to-the-database) and the [setup](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md) refuse two names at one host and port, which `compareDatabases` tells. `readConfig` does not refuse them.

`ROOT_KEY_PATH` is a path to write to. It does not end in `_FILE`, which here means a file to read a secret from.

`SEED_KEY_HASH` is 64 hex digits. It is held as a secret is: `readSeedKeyLocation` says where the strongest source has it, and `readSeedKeyHash` reads it, and refuses another value without repeating it. One source gives it once.

An empty setting counts as not set. A platform may set `DATABASE_PORT` itself: a value that is not a port is refused, also beside a `DATABASE_URL` of the same source.

The pool has a lowest size because a running migration apply holds two connections, and three applies can run at once. A smaller pool would leave no connection for any other request.

### How sources merge

The values of a connection are merged one by one. A URL counts as its parts: the host, the port, the database, the login, the password and the `sslmode`.

- **A source replaces only the values that it gives.** `DATABASE_NAME` over a URL changes the database alone. A URL replaces the host, the port, the database and the login below it, and the password and the `sslmode` when it has them. A URL without a port means 5432.
- **So a password goes with a new host.** A source that names only another host connects there with the password that a weaker source gives.
- **A new address of the server holds for the maintenance connection too,** also over a `DATABASE_MAINTENANCE_URL` of a weaker source, so that the two do not end up on different databases. A maintenance URL of the same or a stronger source keeps its own address.
- **One source gives a value once.** A URL and a part of the same source must agree, and a password is given in exactly one place.
- **A wrong value that a stronger source replaces is no problem.** A URL that is wrong and has an `sslmode` is replaced only when the stronger sources give an `sslmode` too, so that no connection is made with less encryption than asked for.

### Database URL

Percent-encode the user, the password and the database. `sslmode` is the only parameter; any other one is refused.

| `sslmode`                | Connection                                               |
| ------------------------ | -------------------------------------------------------- |
| not set, `disable`       | Not encrypted                                            |
| `no-verify`              | Encrypted, the server's certificate is not checked       |
| `require`, `verify-full` | Encrypted, the certificate and the host name are checked |

Other clients may not check the certificate with `require`; this server always does. For a private certificate authority set `NODE_EXTRA_CA_CERTS`, or choose `no-verify`. `allow`, `prefer` and `verify-ca` are refused, because `pg` and `libpq` read them differently.

## Secrets

`readSecrets` takes the place of each secret from the configuration and gives its value when asked. Each location names its storage and can read the secret there, but does not show it: `valueStorage` gets the secret itself, and `fileStorage` the path of a file. The settings choose the storage: `DATABASE_PASSWORD` holds the secret, and `DATABASE_PASSWORD_FILE` names a file that holds it.

- It reads every secret once at the start. A place that gives no value stops this first read, and the result names each key and setting.
- A value that a setting holds is static and is never read again.
- A file is read on each `get`, so a changed file is in use with the next one. Nothing polls or watches it. One final newline is not part of the secret.
- When a later read fails or finds the file empty, the last value stays in use and `onReadError` is told.

A storage of your own is declared with `defineSecretStorage`, and a place in it is given with `defineSecretLocation`. The place has the type that `read` takes, so a place of another type does not compile. `read` returns `ok({ value })` when it has the value and `nook({ message })` when it has none, and `isStatic` says whether the value can be read once. A storage that throws has a bug, and `readSecrets` does not catch it.

```ts
import { defineSecretLocation, defineSecretStorage, readSecrets, settingNames } from "@thresholdkit/settings";
import { nook, ok } from "@thresholdkit/utilities";

const read = await readSecrets({
  locations: {
    [settingNames.databasePassword]: defineSecretLocation({
      place: "threshold-database",
      setting: settingNames.databasePassword,
      storage: defineSecretStorage({
        isStatic: false,
        name: "custom",
        read: async (name: string) => {
          const value = await loadSecret(name);

          return value === undefined ? nook({ message: `${name} is not stored` }) : ok({ value });
        }
      })
    })
  },
  onReadError: ({ key, message }) => console.error(`${key}: ${message}`)
});
```

## Tests

```sh
vp test --project settings
```

## License

[AGPL-3.0-only](./LICENSE)
