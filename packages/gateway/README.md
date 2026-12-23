# @thresholdkit/gateway

The gateway is where a Threshold app declares its shape. The app says who its tenants are, which scopes it has (the instance, and inside it scopes such as workspaces), and which modules add actions, permissions, routes and tables. The gateway checks that these parts fit together: at compile time where the types can, and again when the app loads, which also catches what the types cannot see.

The gateway does not serve requests, authenticate anyone or enforce a permission yet. It declares and checks the shape; nothing calls it at run time.

[![npm version](https://img.shields.io/npm/v/@thresholdkit/gateway.svg)](https://www.npmjs.com/package/@thresholdkit/gateway) [![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/LICENSE)

**Status:** pre-1.0 prerelease. APIs can change before 1.0.

## Install

```sh
npm install @thresholdkit/gateway
```

## Concepts

- **Instance:** the whole deployment. Every app has exactly one instance.
- **Scope:** a part of the instance that can have its own owner and permissions, such as one workspace. Every scope except the instance has an id.
- **Scope kind:** the type of a scope, such as `workspace`. The instance has the kind `instance`.
- **Tenant:** the value that keeps one customer's data apart in storage. An app without tenants uses `z.null()` as the tenant schema.
- **Structure:** the scope kinds of the app and the function that turns a scope into its chain and target.
- **Chain:** a scope followed by every scope that contains it, ending with the instance. For a workspace it is `[workspace, instance]`.
- **Track:** a set of migrations and the database schema they write to. A module can bring one track for its own tables.
- **Module:** a unit that adds to the app: actions, permissions, routes, owners for scope kinds and a migration track for its tables.
- **Action:** an operation the app offers. It has input and output schemas and a policy.
- **Policy:** the rule that decides who may run an action: a permission the caller must hold, ownership of the scope, or `list`.
- **Owner:** the subject that owns a scope. Owning a scope covers it and the scopes inside it, never the scopes above it.
- **Composition:** the one object that combines a structure, a tenancy and modules, and that the gateway checks.

## How to

### Start without tenants

The smallest working app has no tenants and no modules. Its only scope is the instance.

```ts
import { defineTenancy, defineThresholdComposition, instanceOnly } from "@thresholdkit/gateway";
import { z } from "zod";

// The schema is z.null(), so the tenancy takes no binding and no scoping.
const tenancy = defineTenancy({ schema: z.null() });

export const app = defineThresholdComposition({ modules: [], structure: instanceOnly, tenancy });
```

`instanceOnly` is a ready-made structure with the instance as its only scope kind. `defineThresholdComposition` returns what it was given, after it has checked it. With no modules there is nothing more to check.

### Add an action

An action belongs to a module. This example adds a `workspaces` module with one action, `workspaces.create`. It needs the permission `workspaces:create`, held at the instance, and it has one route.

```ts
import {
  defineAction,
  defineTenancy,
  defineThresholdComposition,
  defineThresholdModule,
  instanceOnly
} from "@thresholdkit/gateway";
import { ok } from "@thresholdkit/utilities";
import { z } from "zod";

const createWorkspace = defineAction({
  class: "management",
  input: z.object({ name: z.string() }),
  output: z.object({ name: z.string() }),
  policy: { permission: "workspaces:create" },
  run: async ({ input }) => ok({ output: { name: input.name } })
});

const workspaces = defineThresholdModule({
  actions: { "workspaces.create": createWorkspace },
  name: "workspaces",
  permissions: { "workspaces:create": ["instance"] },
  routes: [{ action: "workspaces.create", method: "POST", path: "/v1/workspaces" }],
  scopeKinds: ["instance"]
});

export const app = defineThresholdComposition({
  modules: [workspaces],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});
```

`defineAction` parses the input with the `input` schema before `run` is called. If the input does not match, the action returns `nook({ code: "invalid_input" })` and `run` is not called. `ok` and `nook` come from `@thresholdkit/utilities`, which the app installs too.

The policy says who may run the action. The gateway does not check it yet, so for now it only declares the rule:

- `{ permission: "workspaces:create" }`: the caller must hold that permission at the scope.
- `{ owner: true }`: the caller must own the scope.
- `{ list: true }`: an open policy. At the instance any caller may run it. Below the instance, the caller needs a role bound on, or ownership of, the scope or a scope that contains it. The action itself decides what each caller sees.

A permission in a policy must be declared by a module, with the scope kinds where it applies, or be one of the gateway's built-in permissions. The route path starts with `/v1/` and the module name.

### Add a scope kind

A scope kind is a level inside the instance, such as `workspace`. Add it to the structure. The structure's `resolve` turns each scope into a chain and a target. The chain starts with the scope itself and ends with the instance. The target says what a request acts on.

Here the app has no tenants, so every target has the tenant `null`, as in `instanceOnly`. A workspace id that is not a UUID cannot be resolved.

```ts
import {
  defineOwnerStore,
  defineStructure,
  defineTenancy,
  defineThresholdComposition,
  defineThresholdModule
} from "@thresholdkit/gateway";
import { nook, ok } from "@thresholdkit/utilities";
import { z } from "zod";

// Stub for the example. A real store reads and changes the owner in its own table.
const ownerStore = defineOwnerStore({
  ownedBy: async () => [],
  ownerOf: async () => null,
  transfer: async () => ok()
});

const workspaces = defineStructure({
  membershipKind: "instance",
  resolve: async ({ scope }) => {
    if (scope.kind === "instance") {
      return ok({ resolution: { chain: [scope], target: { kind: "tenant", tenant: null } } });
    }

    return z.uuid().safeParse(scope.id).success
      ? ok({ resolution: { chain: [scope, { kind: "instance" }], target: { kind: "tenant", tenant: null } } })
      : nook({ code: "scope_unavailable" });
  },
  scopeKinds: ["instance", "workspace"]
});

const workspaceOwners = defineThresholdModule({
  name: "workspaces",
  owners: { workspace: ownerStore },
  scopeKinds: ["instance", "workspace"]
});

export const app = defineThresholdComposition({
  modules: [workspaceOwners],
  structure: workspaces,
  tenancy: defineTenancy({ schema: z.null() })
});
```

`scope_unavailable` is the code for a scope that cannot be resolved. Every scope kind except the instance needs an owner. So a module must declare the owner with `defineOwnerStore` for each such kind, here `workspace`. The store reads and changes who owns one scope kind. The instance has an owner store of its own, so a module does not declare one for it.

For a module that adds its own names to the database, see [Adding scope kinds and permissions](#adding-scope-kinds-and-permissions).

### Adding scope kinds and permissions

The gateway's own names live in `gatewayTrack`, the migration track to pass to `prepareStorage`. The database stores only scope kinds and permissions that a migration has added. A module adds its own in the migrations of its `track`, which run after the gateway's:

```ts
import type { Generated, Kysely } from "kysely";

// Frozen with the migration: only the columns it writes.
type GatewayTables = {
  permissions: { name: string };
  role_permissions: { permission: string; role_id: string };
  roles: { id: Generated<string>; name: string; predefined: boolean; scope_kind: string };
  scope_kinds: { name: string };
};

export const up = async (db: Kysely<unknown>) => {
  const gateway = db.$extendTables<GatewayTables>().withSchema("gateway");

  // No conflict clause: a name another module already took must stop the migration.
  await gateway.insertInto("scope_kinds").values({ name: "workspace" }).execute();
  await gateway.insertInto("permissions").values({ name: "workspaces:create" }).execute();

  // A role that already exists is left alone, and nothing is returned for it.
  const role = await gateway
    .insertInto("roles")
    .values({ name: "viewer", predefined: true, scope_kind: "workspace" })
    .onConflict((conflict) => conflict.doNothing())
    .returning("id")
    .executeTakeFirst();

  if (role !== undefined) {
    await gateway.insertInto("role_permissions").values({ permission: "catalog:read", role_id: role.id }).execute();
  }
};
```

Add a test that migrates an empty database and compares the names in `gateway.scope_kinds` and `gateway.permissions` with the ones your modules declare.

**Removing or renaming a name.** The database refuses to delete or update a name that is in use, and customers' own roles may use it. An empty test database does not show this.

- Remove a permission: delete its `role_permissions` rows for every role, then the permission. Roles lose it.
- Rename a permission: insert the new name, copy the `role_permissions` rows to it, delete the old rows, then the old name.
- Treat scope kinds as permanent. Removing one means deleting its bindings and roles first.

### Add tenants

A tenant is the value that keeps one customer's data apart. The tenancy gives its schema and `separatedBy`, which says how tenants are kept apart:

- `binding` routes a transaction to one tenant's storage.
- `fields` lists the tenant fields that the binding reads, with one `true` for each. The compiler refuses a missing, unknown, repeated, optional or non-string field, and names it.
- `scoping` names the tracks that run once per tenant.

The binding and the scoping come from `@thresholdkit/postgres`. This example declares them, and the app implements them. Build `fields` and `binding` from the same source: the compiler cannot see a binding that ignores a listed field.

The structure's target carries a tenant that the same schema parses. The structure and the tenancy must use the same schema output, or the composition does not compile.

```ts
import type { TenantBinding, TrackScoping } from "@thresholdkit/postgres";

import {
  defineOwnerStore,
  defineStructure,
  defineTenancy,
  defineThresholdComposition,
  defineThresholdModule,
  type TenantSeparation
} from "@thresholdkit/gateway";
import { nook, ok } from "@thresholdkit/utilities";
import { z } from "zod";

const workspaceSchema = z.strictObject({ workspaceId: z.uuid() }).readonly().brand<"Workspace">();

// Declared, not implemented here. The binding routes a transaction to one workspace, and the scoping names the tracks that run per tenant.
declare const binding: TenantBinding<Readonly<{ workspaceId: string }>>;
declare const scoping: TrackScoping;

const separatedBy: TenantSeparation<"workspaceId"> = { binding, fields: { workspaceId: true }, scoping };

export const tenancy = defineTenancy({ schema: workspaceSchema, separatedBy });

const ownerStore = defineOwnerStore({
  ownedBy: async () => [],
  ownerOf: async () => null,
  transfer: async () => ok()
});

const workspaces = defineStructure({
  membershipKind: "instance",
  resolve: async ({ scope }) => {
    if (scope.kind === "instance") {
      return ok({ resolution: { chain: [scope], target: { kind: "instance" } } });
    }

    const tenant = workspaceSchema.safeParse({ workspaceId: scope.id });

    return tenant.success
      ? ok({ resolution: { chain: [scope, { kind: "instance" }], target: { kind: "tenant", tenant: tenant.data } } })
      : nook({ code: "scope_unavailable" });
  },
  scopeKinds: ["instance", "workspace"]
});

const workspaceOwners = defineThresholdModule({
  name: "workspaces",
  owners: { workspace: ownerStore },
  scopeKinds: ["instance", "workspace"]
});

export const app = defineThresholdComposition({ modules: [workspaceOwners], structure: workspaces, tenancy });
```

### When a composition is refused

The gateway refuses a composition in two places.

**At compile time**, the types reject a composition whose parts do not fit. The line marked `@ts-expect-error` below is refused: its module uses `region`, a scope kind that the structure `instanceOnly` does not have.

**At load time**, the checks run when the composition is defined. They repeat some type rules for values the types cannot follow, such as a spread copy of a module or a name widened to `string`, and add checks the types cannot make, such as two modules with the same name. They throw a `TypeError` that names every problem. Here two modules have the same name:

```ts
import {
  defineOwnerStore,
  defineThresholdComposition,
  defineTenancy,
  defineThresholdModule,
  instanceOnly
} from "@thresholdkit/gateway";
import { ok } from "@thresholdkit/utilities";
import { z } from "zod";

const ownerStore = defineOwnerStore({
  ownedBy: async () => [],
  ownerOf: async () => null,
  transfer: async () => ok()
});

const tenancy = defineTenancy({ schema: z.null() });

const regions = defineThresholdModule({
  name: "regions",
  owners: { region: ownerStore },
  scopeKinds: ["instance", "region"]
});

// @ts-expect-error: the structure has no `region` kind, so the composition does not compile.
defineThresholdComposition({ modules: [regions], structure: instanceOnly, tenancy });

const workspaces = defineThresholdModule({ name: "workspaces", scopeKinds: ["instance"] });
const workspacesCopy = defineThresholdModule({ name: "workspaces", scopeKinds: ["instance"] });

try {
  defineThresholdComposition({ modules: [workspaces, workspacesCopy], structure: instanceOnly, tenancy });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
}
// The composition is invalid: more than one module is named "workspaces".
```

The load-time messages are:

- `more than one module is named "workspaces"`
- `more than one action is named "workspaces.create"`
- `more than one permission is named "workspaces:create"`, also for a built-in permission such as `keys:manage`
- `more than one route is declared for "POST /v1/workspaces"`
- `more than one migration track is named "workspaces"`, also for the built-in tracks `engine` and `gateway`
- `more than one migration track uses the database schema "workspaces"`
- `more than one module declares the owner of scope kind "workspace"`
- `a module declares the owner of scope kind "instance", which the gateway already owns`
- `no module declares the owner of scope kind "workspace"`
- `module "regions" uses scope kind "region", which the structure does not have`
- `module "x" declares the owner of scope kind "workspace", which is not one of its scope kinds`
- `permission "x:do" applies at scope kind "workspace", which module "x" does not list`
- `module name "keys" is reserved for the gateway`
- `action "keys.list" uses a name reserved for the gateway`
- `route "GET /v1/migrations" of module "workspaces" is outside "/v1/workspaces"`
- `route "GET /v1/workspaces" uses action "workspaces.list", which module "workspaces" does not declare`
- `action "workspaces.create" needs permission "workspaces:create", which module "workspaces" does not declare`

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- Zod 4 is a dependency and is installed with this package.
- PostgreSQL 15 or later for `gatewayTrack`. Prepare it with `prepareStorage` from `@thresholdkit/postgres` before any access table is used. The track also seeds the `instance` scope kind, five permissions and three predefined roles (`admin`, `migrator`, `viewer`).
- `ok` and `nook` come from `@thresholdkit/utilities`, and tenant types from `@thresholdkit/postgres`. Install both in the app.

## Integration tests

`src/database/gatewayTrack.integration.test.ts` runs the track against PostgreSQL. From the repository root, run `vp run test:integration` with Docker running: it starts its own PostgreSQL 15 container. To use a PostgreSQL server you run yourself, set `INTEGRATION_POSTGRES_HOST`, `INTEGRATION_POSTGRES_PORT`, `INTEGRATION_POSTGRES_USER` and `INTEGRATION_POSTGRES_PASSWORD`. When `INTEGRATION_POSTGRES_HOST` is set, no container starts.

## Related packages

- [`@thresholdkit/engine`](https://www.npmjs.com/package/@thresholdkit/engine)
- [`@thresholdkit/postgres`](https://www.npmjs.com/package/@thresholdkit/postgres)

## License

AGPL-3.0-only. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
