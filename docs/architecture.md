# How the packages fit together

An app declares its shape with `gateway`, prepares its database with `setup-kit`, describes its API with `docs` and starts with `server`. Each package below uses only packages further down the list.

1. [`setup`](../packages/setup/README.md) is the setup command of the Community Edition.
2. [`setup-kit`](../packages/setup-kit/README.md) prepares a PostgreSQL database for an app's composition.
3. [`boot`](../packages/boot/README.md) holds the steps that prepare an instance, used by the setup and the server.
4. [`community`](../packages/community/README.md) declares the composition of the Community Edition.
5. [`docs`](../packages/docs/README.md) describes the API of a composition.
6. [`server`](../packages/server/README.md) wires one instance, and serves its routes.
7. [`settings`](../packages/settings/README.md) reads the settings and secrets of an instance.
8. [`gateway`](../packages/gateway/README.md) authenticates and authorizes each request, and owns keys, roles and ownership.
9. [`routes`](../packages/routes/README.md) declares HTTP routes and checks them in the types.
10. [`postgres`](../packages/postgres/README.md) provides connections, transactions and migration tracks on PostgreSQL.
11. [`engine`](../packages/engine/README.md) runs applies, ledger reads and catalog reads. It reaches the database through an interface that `postgres` implements.

[packages](../packages/README.md) lists every package with its license.
