# @thresholdkit/setup

The setup command of the Threshold Community Edition, which has no modules and no tenants. It prepares a PostgreSQL database, 15 or later, for an instance: the logins, the database, the migrations, the rights of the server's login and the first owner. The owner's key is a new one in `owner.key`, or [your own](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md#the-first-owner), from `SEED_KEY_HASH`. [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md) then starts on it.

**Status:** pre-1.0. APIs can change before 1.0.

## Run it

```sh
npx @thresholdkit/setup@<version>
```

`vpx` and `pnpm dlx` run it the same way. **Always write the version, the one of the server that uses the database:** a newer setup migrates the database past what that server knows. The command is `threshold-setup` once the package is installed.

In this repository `npx` takes the setup that is built from the source, so no version is written. From the root:

```sh
vp install
vp run -r build
npx @thresholdkit/setup
```

It takes [arguments](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md#arguments), and `--help`, or `-h`, lists them:

```sh
npx @thresholdkit/setup@<version> --env-file=.env.staging
```

On a terminal it asks what it needs, shows what it will do and waits for your yes. With arguments, with a setting that already says where the database is, or without a terminal, it asks nothing. It writes to its current directory. [What it asks, what it does and what it gives each login](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md) are those of `setup-kit`, which this command is made of.

## Recover the owner

When the owner's key is lost or has leaked, this makes a new one, in `recovered-owner.key`. With `--revoke-others` the old owner's key and every other key bound at the instance also stop working:

```sh
npx @thresholdkit/setup@<version> recover
npx @thresholdkit/setup@<version> recover --revoke-others
```

Run it where the `.env` of the setup is, or give it the [settings](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md#arguments). It needs the login that owns the tables, says what it will do and asks first. Without a terminal it needs `--yes`. [What it changes and what it refuses](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md#recover-the-owner) is described in `setup-kit`.

## Related packages

- [`setup-kit`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md) does the work, and gives a composition of your own its command.
- [`community`](https://github.com/thresholdkit/threshold/blob/main/packages/community/README.md) declares the composition that this command sets up.
- [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md) starts on the database that the setup prepared.

## License

[AGPL-3.0-only](./LICENSE)
