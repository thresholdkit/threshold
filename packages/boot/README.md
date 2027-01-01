# @thresholdkit/boot

The steps that prepare a Threshold instance on a PostgreSQL database. `prepareDatabase` migrates the tracks of a composition and gives the server's login its rights. `runBootChecks` runs the boot checks of its modules. `createFirstOwner` creates the first owner and writes its key to a file. `isTaken`, `writeSecretFile` and `hasOwner` are the checks and the file writes around them. `createDb` and `probe` open the connection of the login that owns the tables and ask whether it answers, and `describeCause` says what an error was without its message, which can hold values of the settings.

It asks nothing and reads no settings. `prepareDatabase` takes a `report` function, which gets one line for each step done, and the caller decides where the lines go and what to refuse. The terminal setup is [`setup-kit`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md), and [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md) runs the steps when it starts.

**Status:** pre-1.0. APIs can change before 1.0.

## Prepare a database

`db` logs in as the owner of the tables. Pass the server's login as `serverLogin`, or `undefined` when the server logs in as the owner.

```ts
import { createFirstOwner, prepareDatabase } from "@thresholdkit/boot";
import { reconcileModes } from "@thresholdkit/postgres";

const prepared = await prepareDatabase({
  composition,
  db,
  mode: reconcileModes.apply,
  report: console.log,
  serverLogin: "threshold_server"
});

if (prepared.ok) {
  await createFirstOwner({ db, keyFile: "owner.key" });
}
```

`prepareDatabase` reports the migration line, then the grant line, in that order. It returns `{ ok: true }`, or the failure of the storage check unchanged, which is not reported. With `reconcileModes.check` it migrates nothing, and it grants nothing in any mode but `apply`. A grant that throws propagates after the migration line is reported.

The grant waits for any other grant on the same database, so servers can start at once. It gives up after 30 seconds of waiting for a lock, or after `lockTimeoutMs`, and throws the `55P03` of PostgreSQL.

`runBootChecks({ modules, now })` runs each module's `bootCheck`, in module order. It returns `{ ok: true, warnings }`, each warning with its module, which `describeBootWarning` makes a line of, or `{ ok: false, code, module, warnings }` at the first refusal, with the warnings of the modules before it.

`createFirstOwner` returns `{ ok: true, outcome }`, where `outcome` is `minted` when it created the owner and `null` when the answer failed. It returns `{ ok: false, cause, code: "key_not_written" }` when the key file cannot be written. It reports nothing.

## Tests

The steps are tested through the integration tests of [`setup-kit`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md#tests) and [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md), which need Docker.

## Related packages

- [`setup-kit`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md) runs these steps for the setup command, with the checks and the messages of a terminal.
- [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md) runs these steps at start, except the first owner.
- [`gateway`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md) declares the composition and creates the first owner.
- [`postgres`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/README.md) runs the migrations of each track.

## License

[AGPL-3.0-only](./LICENSE)
