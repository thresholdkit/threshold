# @thresholdkit/boot

The steps that prepare a Threshold instance on a PostgreSQL database. `prepareDatabase` migrates the tracks of a composition and gives the server's login its rights. `runBootChecks` runs the boot checks of its modules. `checkRuntimeLogin` says what is wrong with the rights of the server's login. `createFirstOwner` creates the first owner when there is none, as the policy of the app allows. `isTaken`, `writeSecretFile` and `hasOwner` are the checks and the file writes around them. `createDb` and `probe` open the connection of the login that owns the tables and ask whether it answers, and `describeCause` says what an error was without its message, which can hold values of the settings.

It asks nothing and reads no settings. `prepareDatabase` takes a `report` function, which gets one line for each step done, and the caller decides where the lines go and what to refuse. The terminal setup is [`setup-kit`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md), and [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md) runs the steps when it starts.

**Status:** pre-1.0. APIs can change before 1.0.

## Prepare a database

`db` logs in as the owner of the tables. Pass the server's login as `serverLogin`, or `undefined` when the server logs in as the owner.

```ts
import { bootCommands, createFirstOwner, ownerPolicies, prepareDatabase } from "@thresholdkit/boot";
import { reconcileModes } from "@thresholdkit/postgres";

const prepared = await prepareDatabase({
  composition,
  db,
  mode: reconcileModes.apply,
  report: console.log,
  serverLogin: "threshold_server"
});

if (prepared.ok) {
  await createFirstOwner({
    command: bootCommands.setup,
    db,
    keyFile: "owner.key",
    ownerPolicy: ownerPolicies.onStart,
    seedKeyHash: null
  });
}
```

`prepareDatabase` reports the migration line, then the grant line, in that order. It returns `{ ok: true, isDatabaseAhead }`, or the failure of the storage check unchanged, which is not reported. With `reconcileModes.check` it migrates nothing, and it grants nothing in any mode but `apply`. A grant that throws propagates after the migration line is reported.

The login may read and write the tables of the tracks and read the migration ledger. Where a track lists [`updatableColumns`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/README.md#updatable-columns), it may update only those columns of each table named there, so a shorter list takes rights back. A table or column that does not exist throws PostgreSQL's error, and no right changes.

A database that is newer than the tracks, which includes one with a track that the composition no longer has, is given no rights: an older version would widen what a newer one limited, or name a table that is gone. The login keeps the rights that it has, and `report` gets a line that says so. The ledgers are read again under the lock of the grant, so a server that waited while a newer one migrated gives nothing either, and one whose tracks the ledgers no longer fit returns that refusal.

The grant waits for any other grant on the same database, so servers can start at once. It gives up after 30 seconds of waiting for a lock, or after `lockTimeoutMs`, and throws the `55P03` of PostgreSQL.

`runBootChecks({ modules, now })` runs each module's `bootCheck`, in module order. It returns `{ ok: true, warnings }`, each warning with its module, which `describeBootWarning` makes a line of, or `{ ok: false, code, module, warnings }` at the first refusal, with the warnings of the modules before it.

`checkRuntimeLogin({ db, isDatabaseAhead, tracks })` takes a connection of the login to check and gives its `loginFindings`, none when row level security holds it and it may update no column that a track does not list. About row level security they are: a superuser, which is then the only finding, `BYPASSRLS`, a table of `tracks` or of the migration ledger that it owns itself or through a role, and a superuser or `BYPASSRLS` role that it may switch to. `login_updates_unlisted_columns` says that the login, or a role that it may switch to, may update a column that a track's [`updatableColumns`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/README.md#updatable-columns) leaves out, whoever granted the right, `public` included. An owner of tables is named for that instead. `isDatabaseAhead` is what `prepareDatabase` returned: on a newer database the newer version decides what may be updated, so this finding is left out. `describeLoginFinding` says what a finding means, and `loginPolicies` names what a start may do about one, `warn` or `refuse`. It reports nothing.

`createFirstOwner` makes the key of `seedKeyHash` the owner, or else a new key that it writes to `keyFile`. `ownerPolicy` is `ownerPolicies.onStart` or `ownerPolicies.setupOnly`, and `command` says what runs it: with `setupOnly` a start creates nothing, and the setup takes a seed key only. It returns `{ ok: true, outcome }`, where `outcome` is `minted`, `seeded` or `already_bootstrapped`, the last with `seedKeyIgnored`. A refusal is `{ ok: false, code }`, one of `bootRefusals`, and makes no owner, no key and no key file, while a file in the way stays as it was: `key_file_in_the_way`, `key_not_written` with its `cause`, `login_not_owner`, `not_bootstrapped`, `root_key_output_missing`, `seed_key_inactive` and `seed_key_required`. The one exception is a commit that fails after the key was written: it is not a refusal, it throws, and leaves the file, so the next start refuses with `key_file_in_the_way`. It reports nothing.

`describeOwnerRefusal` says what a refusal means, and `checkOwnerKey` tells before anything changes that no key could be made for the first owner.

With an owner, any login will do. Without one, `db` logs in as the owner of the tables.

`writeSecretFile` writes a file beside its path and links it there, readable by its user only; on Windows the rights of the directory decide. It replaces nothing and shows no part of the content, so the file system must support hard links. It returns `ok()`, or `nook()` with `key_file_in_the_way` when the path is taken and `key_not_written` otherwise, each with the error of the file system as `cause`. When it fails it removes its files again. If that fails too, a `.tmp` file with the content stays beside the path. For the first owner that key was never valid, so delete the file.

## Tests

The steps are tested through the integration tests of [`setup-kit`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md#tests) and [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md), which need Docker.

## Related packages

- [`setup-kit`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md) runs these steps for the setup command, with the checks and the messages of a terminal.
- [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md) runs these steps at start.
- [`gateway`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md) declares the composition and creates the first owner.
- [`postgres`](https://github.com/thresholdkit/threshold/blob/main/packages/postgres/README.md) runs the migrations of each track.

## License

[AGPL-3.0-only](./LICENSE)
