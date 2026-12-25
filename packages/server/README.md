# @thresholdkit/server

The server side of one Threshold instance: it reads the settings of an instance and its secrets, and makes the instance that authenticates, authorizes and runs requests. It does not serve HTTP yet.

**Status:** pre-1.0 and not published to npm. APIs can change before 1.0.

## Settings

`readConfig(env)` takes a record of settings and reads nothing else, so pass it `process.env` or your own object. It returns either the configuration or every problem at once, each with the name of its setting and never with a value.

```ts
import { readConfig } from "@thresholdkit/server";

const result = readConfig({
  DATABASE_PASSWORD_FILE: "/run/secrets/database",
  DATABASE_URL: "postgres://app@db:5432/threshold"
});

if (!result.ok) {
  result.problems.forEach(({ message, setting }) => console.error(`${setting}: ${message}`));
}
```

| Setting                                                               | Meaning                                               | Default                         |
| --------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------- |
| `DATABASE_URL`                                                        | The connection that serves requests                   | required                        |
| `DATABASE_PASSWORD`, `DATABASE_PASSWORD_FILE`                         | Its password, when the URL holds none                 |                                 |
| `DATABASE_MAINTENANCE_URL`                                            | The connection for work that spans the whole database | `DATABASE_URL` and its password |
| `DATABASE_MAINTENANCE_PASSWORD`, `DATABASE_MAINTENANCE_PASSWORD_FILE` | The maintenance password, when its URL holds none     |                                 |
| `DATABASE_POOL_SIZE`                                                  | Connections that serve requests, at least 7           | 10                              |
| `PORT`                                                                | The port to serve on                                  | 3000                            |

`DATABASE_MAINTENANCE_URL` defaults to `DATABASE_URL`. With only `DATABASE_URL`, one login owns the tables and serves requests, so row level security does not protect the gateway's tables. For [that protection](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#protect-the-gateway-tables), give `DATABASE_URL` a login that does not own the tables, and set `DATABASE_MAINTENANCE_URL` to the owner's.

Give each connection its password in exactly one place. An empty setting counts as not set.

The pool has a lowest size because a running migration apply holds two connections, and three applies can run at once. A smaller pool would leave no connection for any other request.

### Database URL

Percent-encode the user, the password and the database. `sslmode` is the only parameter; any other one is refused.

| `sslmode`                | Connection                                               |
| ------------------------ | -------------------------------------------------------- |
| not set, `disable`       | Not encrypted                                            |
| `no-verify`              | Encrypted, the server's certificate is not checked       |
| `require`, `verify-full` | Encrypted, the certificate and the host name are checked |

Other clients may not check the certificate with `require`; this server always does. For a private certificate authority set `NODE_EXTRA_CA_CERTS`, or choose `no-verify`. `allow`, `prefer` and `verify-ca` are refused, because `pg` and `libpq` read them differently.

## Secrets

`createSecrets` takes the place of each secret from the configuration and gives its value when asked.

```ts
import { createSecrets, readConfig, settingNames } from "@thresholdkit/server";

const settings = readConfig(process.env);

if (settings.ok) {
  const result = await createSecrets({
    locations: { [settingNames.databasePassword]: settings.config.database.password },
    onReadError: ({ error, key }) => console.error(`${key}: ${error.message}`)
  });

  if (result.ok) {
    const password = await result.secrets.get(settingNames.databasePassword);
  }
}
```

- It reads every secret once at the start. A file that is missing or empty stops this first read, and the result names each key and setting.
- After that, a file is read on each `get`, so a changed file is in use with the next one. Nothing polls or watches it. One final newline is not part of the secret.
- A value from the environment or from a URL is never read again.
- When a later read fails or finds the file empty, the last value stays in use and `onReadError` is told.

## Start an instance

`defineThreshold` makes the pool, the engine, the storage and the [Door](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#run-a-request) from your composition, the configuration and the secrets. The composition's tenancy is the one it uses.

```ts
const threshold = defineThreshold({
  composition,
  config: settings.config,
  onPoolError: (error) => console.error(error.message),
  secrets: result.secrets
});

const answer = await threshold.run({
  command: { type: catalogCommands.ledger },
  credential: apiKey,
  requestId: randomUUID(),
  target: null
});

await threshold.close();
```

- It returns the Door's `act`, `apply` and `run`, and `close`. It migrates nothing: prepare the database and make the first owner before.
- It serves with the `DATABASE_URL` connection. Give it a [login that does not own the tables](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#protect-the-gateway-tables).
- No connection is opened until a call needs one.
- The password is read when a connection is opened. A password that changed in the database and in its file is in use with the next connection. Until the file holds it, a new connection fails with `28P01`; no restart is needed after.
- `close` waits for the work that holds a connection, then ends every connection.

## Tests

```sh
vp test --project server
vp run test:integration
```

The integration tests need Docker: they start their own PostgreSQL.

## Related packages

- [`@thresholdkit/gateway`](https://github.com/thresholdkit/threshold/tree/main/packages/gateway#readme): the composition that an instance serves.
- [`@thresholdkit/postgres`](https://github.com/thresholdkit/threshold/tree/main/packages/postgres#readme): the pools that these settings configure.

## License

[AGPL-3.0-only](./LICENSE)
