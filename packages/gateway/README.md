# @thresholdkit/gateway

The gateway is where a Threshold app declares its shape. The app says who its tenants are, which scopes it has (the instance, and inside it scopes such as workspaces), and which modules add actions, permissions, routes and tables. The gateway checks that these parts fit together: at compile time where the types can, and again when the app loads, which also catches what the types cannot see.

At run time, the Door is the one way in: it authenticates an API key, checks the policy and the modules' admission checks, and then runs an action or an engine command. The gateway is not an HTTP server, so an app calls the Door from its own request handlers. Roles, keys and ownership are managed through the Door too, and [`bootstrapOwner`](#create-the-first-owner) makes the first owner.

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
- **Admission check:** a module's say on a request that the policy already allows. It admits or refuses, and can attach notices.
- **Door:** the object that takes a request, checks it and runs the action or command.
- **Owner:** the subject that owns a scope. Owning a scope covers it and the scopes inside it, never the scopes above it.
- **Role:** a named set of permissions for one scope kind, which a binding gives a subject at a scope. A role can belong to one scope.
- **Composition:** the one object that combines a structure, a tenancy and modules, and that the gateway checks.

## How to

### Start without tenants

The smallest working app has no tenants and no modules. Its only scope is the instance.

```ts
import { defineTenancy, defineComposition, instanceOnly } from "@thresholdkit/gateway";
import { z } from "zod";

export const app = defineComposition({
  modules: [],
  structure: instanceOnly,
  // The schema is z.null(), so the tenancy takes no binding and no scoping.
  tenancy: defineTenancy({ schema: z.null() })
});
```

`instanceOnly` is a ready-made structure with the instance as its only scope kind. `defineComposition` returns what it was given, after it has checked it, with four more members: [`access`](#the-root-api), the gateway's own actions, `rootApi`, the [root API](#the-root-api) that runs them, `router`, [one router](#declare-routes) of every route of the server, and `tracks`, the migration tracks of the engine, the gateway and the modules in the order they run.

### Add an action

An action belongs to a module. A module's routes are under its name, so the name is one plain path segment: a letter, then letters, digits, `_` or `-`. This example adds a `workspaces` module with one action, `workspaces.create`. It needs the permission `workspaces:create`, held at the instance, and it has one route.

```ts
import {
  actionClasses,
  createPermissions,
  defineAction,
  defineActions,
  defineNameSchema,
  createRouter,
  defineTenancy,
  defineComposition,
  defineModule,
  instanceOnly,
  INSTANCE_KIND
} from "@thresholdkit/gateway";
import { ok, createCommands } from "@thresholdkit/utilities";
import { z } from "zod";

// { create: "workspaces:create" }
const workspacePermissions = createPermissions("workspaces", ["create"]);

const workspaceActions = defineActions({
  actions: {
    create: defineAction({
      class: actionClasses.management,
      // A name that a person types, at most as long as its column.
      input: z.object({ name: defineNameSchema(100) }),
      output: z.object({ name: z.string() }),
      policy: { permission: workspacePermissions.create },
      run: async ({ input }) => ok({ output: { name: input.name } }),
      summary: "Creates a workspace."
    })
  },
  // { create: "workspaces.create" }
  commands: createCommands("workspaces", ["create"])
});

const workspaces = defineModule({
  actions: workspaceActions,
  name: "workspaces",
  permissions: { [workspacePermissions.create]: [INSTANCE_KIND] },
  router: createRouter((router) => router.post("/", workspaceActions.create)),
  scopeKinds: [INSTANCE_KIND]
});

export const app = defineComposition({
  modules: [workspaces],
  structure: instanceOnly,
  tenancy: defineTenancy({ schema: z.null() })
});
```

`defineActions` keeps each action under its command's short name, here `workspaceActions.create`, and gives it the command's full name as `name`, here `workspaces.create`. The gateway knows an action by its full name. A command without an action, and an action without a command, do not compile. The module keeps the literal names, so it refuses a route that runs an action it does not declare.

A module takes one set of actions, with one command prefix. Actions for another resource, such as `cards` beside `pages`, belong to a module of their own. Never spread two sets into one object: both can have a `create`, and the later one would replace the earlier.

`createPermissions("workspaces", ["create"])` names the module's permissions: it returns `{ create: "workspaces:create" }`. A policy and the module's `permissions` use these names, so a misspelled or undeclared one does not compile. A migration writes the names as literals, because an applied migration never changes.

`defineNameSchema(maxLength)` is the gateway's own schema for a name: 1 to `maxLength` characters, with no control or format character, no half of a surrogate pair and no space at either end.

`summary` is one line saying what the action does. It is the summary of the action's operation in the [API document](https://github.com/thresholdkit/threshold/blob/main/packages/docs/README.md#the-documents). It cannot be blank. A request and an answer are JSON, so take a date as `z.iso.datetime()`, not `z.date()`, which refuses the text of one, and a large integer as a string, not `bigint`.

Describe a field where the name does not say it all with `.meta`, such as `z.string().meta({ description: "Shown above the page.", examples: ["Roadmap"] })`. The description and the examples are those of the field in the API document. Nothing checks an example against its schema, so check it in a test. Give each body and answer schema, and a nested one worth a name, `.meta({ id: "PascalCaseName" })`: it is the name of the component in the document. The ids are shared by the whole process, so start each with the name of what it belongs to, such as `PageList`.

`class` is one of the [action classes](#action-classes).

`defineAction` parses the input with the `input` schema before `run` is called. If the input does not match, the action returns `nook({ code: "invalid_input" })` and `run` is not called. A successful output is parsed with the `output` schema, so fields that an object schema does not declare are dropped, and an output that does not match throws. `ok` and `nook` come from `@thresholdkit/utilities`, which the app installs too.

An action can answer errors of its own. Declare each one once with `defineErrors`, and list on the action those that `run` may return:

```ts
import { actionClasses, defineAction, defineErrors } from "@thresholdkit/gateway";
import { failureStatuses } from "@thresholdkit/routes";
import { nook, ok } from "@thresholdkit/utilities";
import { z } from "zod";

const pageErrors = defineErrors({
  titleTaken: { code: "title_taken", status: failureStatuses.conflict, summary: "Another page has this title." }
});

export const createPage = defineAction({
  class: actionClasses.management,
  errors: [pageErrors.titleTaken],
  input: z.strictObject({ title: z.string() }),
  output: z.object({ title: z.string() }),
  policy: { list: true },
  run: async ({ input }) =>
    input.title === "Home" ? nook({ code: pageErrors.titleTaken.code }) : ok({ output: { title: input.title } }),
  summary: "Creates a page."
});
```

- `code` is what a caller tells the error by, in snake_case. `status` is one of `failureStatuses` of `@thresholdkit/routes`. `summary` is one sentence for people, which holds no values and cannot be blank.
- `run` returns a declared code or `invalid_input`, which every action has and none lists. Another code does not compile.
- One code means one thing. A composition that declares a code with two statuses or summaries is refused, also when one of them is the gateway's own. So share the declaration instead of writing it again. The gateway exports its own, such as `ruleErrors.forbidden`.
- `all()` of a set lists its errors in the order written, and `all` is not a name for an error. An action that calls `context.checkNewOwner` lists `errors: newOwnerErrors.all()`, or spreads it beside others.
- `errors` is a list on every branch, with every code written out. A list typed as `readonly ActionError[]`, or one that a condition may leave undefined or out, does not compile: `run` could then return a code that the action does not declare.

The policy says who may run the action. The [Door](#run-a-request) checks it before the action runs:

- `{ permission: workspacePermissions.create }`: the caller must hold that permission at the scope.
- `{ owner: true }`: the caller must own the scope, or a scope that contains it.
- `{ list: true }`: an open policy. At the instance any caller may run it. Below the instance, the caller needs a role bound on, or ownership of, the scope or a scope that contains it. A binding to [another scope's role](#give-a-scope-its-own-roles) does not count. The action itself decides what each caller sees.

A permission in a policy must be declared by a module, with the scope kinds where it applies, or be one of the gateway's built-in permissions. Every action of a module has a route, which [its router declares](#declare-routes).

The gateway authorizes the target of a request and nothing else. An action checks every other id in its input, and the kind of the target where that matters. `context.accessAt(scope)` answers what the caller holds at another scope, or `null` when that scope does not resolve.

The `context` that `run` receives holds these:

- `access()`: what the caller holds at the target.
- `accessAt(scope)`: what the caller holds at another scope, or `null` when that scope does not resolve. Not for use inside a transaction.
- `checkNewOwner({ memberOf, owner, tx })`: for an action that creates a scope. Call it inside `tx`, before the inserts.
- `db`: the Kysely database that the action reads and writes through.
- `instanceAccess({ tx })`: what the caller holds at the instance, read again inside `tx`.
- `now`: the time at which the request began.
- `principal`: the subject of the caller's key, such as `key:<id>`. `createKeySubject(id)` builds such a subject.
- `resolution`: the chain and the target of the request.
- `visibility()`: what a list may show the caller.

`visibility()` gives `{ everything: true }` to the instance owner. For any other caller it gives `bound`, the scopes where the caller has a role binding, and `owned()`, which returns the scopes the caller owns. `owned()` reads the owner stores only when it is called. These values say which scopes the caller is related to, not what the caller may do there. An action with an open policy admits any valid key, so it must filter what each caller sees with `visibility`:

```ts
const boardActions = defineActions({
  actions: {
    list: defineAction({
      class: actionClasses.read,
      input: z.strictObject({}),
      output: z.object({ boards: z.array(z.object({ id: z.string() })) }),
      policy: { list: true },
      run: async ({ context }) => {
        const visibility = await context.visibility();

        return ok({
          output: {
            boards: await readBoards({
              db: context.db,
              scopes: visibility.everything ? null : [...visibility.bound, ...(await visibility.owned())]
            })
          }
        });
      },
      summary: "Lists the boards that the caller may see."
    })
  },
  commands: createCommands("boards", ["list"])
});
```

`readBoards` is the app's own query. With `scopes` null it reads every board; otherwise it reads only the boards in those scopes.

### Action classes

Every action has a `class` from `actionClasses`. A module's admission check gets it, and can refuse a request by it before the action runs. A `GET` route runs only a `read` action.

| Class        | What the action does                    | Such as                                |
| ------------ | --------------------------------------- | -------------------------------------- |
| `operation`  | Day-to-day use of what is set up        | Applying the catalog                   |
| `read`       | Looks at how things are set up          | Listing keys, reading the catalog      |
| `management` | Changes structure or access             | Creating a key, granting a role        |
| `security`   | Takes access away or hands over control | Revoking a key, transferring ownership |

To choose, ask in this order and take the first that fits:

1. Does it take access away, or hand control to someone else? `security`.
2. Does it change what exists or who may do what? `management`.
3. Does it only look at how things are set up? `read`.
4. Otherwise it uses what is set up: `operation`.

This module refuses changes while the app is paused, and still lets people look and revoke a leaked key. Applying the catalog is `operation`, so it is refused too, and reading the catalog is `read`, so it is not.

```ts
import { type ActionClass, actionClasses, defineModule, INSTANCE_KIND } from "@thresholdkit/gateway";
import { nook, ok } from "@thresholdkit/utilities";

const allowedWhilePaused: ReadonlySet<ActionClass> = new Set([actionClasses.read, actionClasses.security]);

export const definePause = (isPaused: () => Promise<boolean>) =>
  defineModule({
    admission: async ({ actionClass }) =>
      !allowedWhilePaused.has(actionClass) && (await isPaused())
        ? nook({ notices: [], reason: "paused" })
        : ok({ notices: [] }),
    name: "pause",
    scopeKinds: [INSTANCE_KIND]
  });
```

### Declare routes

A module's `router` says which HTTP method and path runs each of its actions. The router only collects these declarations: the gateway does not serve HTTP. Each option of a route and of a group is documented on its type, which an editor shows. This is `pages.ts`:

```ts
import {
  actionClasses,
  createPermissions,
  createScopeKinds,
  defineAction,
  defineActions,
  createRouter,
  defineModule
} from "@thresholdkit/gateway";
import { failureStatuses, successStatuses } from "@thresholdkit/routes";
import { ok, createCommands } from "@thresholdkit/utilities";
import { z } from "zod";

const pagePermissions = createPermissions("pages", ["create"]);
const scopeKinds = createScopeKinds(["board"]);

export const pageActions = defineActions({
  actions: {
    create: defineAction({
      class: actionClasses.management,
      input: z.strictObject({ title: z.string() }),
      output: z.object({ id: z.string() }),
      policy: { permission: pagePermissions.create },
      run: async ({ input }) => ok({ output: { id: input.title } }),
      summary: "Creates a page on a board."
    }),
    list: defineAction({
      class: actionClasses.read,
      input: z.strictObject({ boardId: z.string(), limit: z.number() }),
      output: z.object({ titles: z.array(z.string()) }),
      policy: { list: true },
      run: async () => ok({ output: { titles: [] } }),
      summary: "Lists the pages of a board."
    })
  },
  commands: createCommands("pages", ["create", "list"])
});

export const pages = defineModule({
  actions: pageActions,
  name: "pages",
  permissions: { [pagePermissions.create]: [scopeKinds.instance] },
  router: createRouter((router) =>
    router.group("/:boardId", { target: { kind: scopeKinds.board, param: "boardId" } }, (board) =>
      board
        .get("/", pageActions.list, {
          query: z.object({ limit: z.coerce.number() }),
          input: ({ params, query }) => ({ boardId: params.boardId, limit: query.limit })
        })
        .post("/", pageActions.create, {
          body: z.strictObject({ name: z.string() }),
          input: ({ body }) => ({ title: body.name }),
          response: z.strictObject({ pageId: z.string() }),
          respond: ({ id }) => ({ status: successStatuses.created, body: { pageId: id } })
        })
    )
  ),
  scopeKinds: scopeKinds.all()
});
```

This module serves `GET /pages/:boardId` and `POST /pages/:boardId`. A module's routes are under its name, and the gateway puts the API version before that. `router` of the composition uses the root API and then the router of each module under `/<version>/<module>`, so `app.router.getRoutes()` lists every route with its full path.

Before you start:

- **Every route runs an action** through the [Door](#run-a-request), so the policy and admission always apply. A router takes no other handler and no middleware, and every action of a module needs a route.
- **A wrong route does not compile.** The types check the path, the action and the target: a path is `/`, or segments of lowercase letters, digits and `-`, or `:name`; a `get` runs only an action of class `read`; a `get` or a `delete` without `input` and `query` runs only an action whose input is an object schema; one place in a path has one param name; a param is taken by a target or by `input`; and a target is of a kind that the module lists, never the instance. Nothing checks this again when the app loads, so write paths, names and kinds as literals: one typed as `string` passes.
- **Chain the calls.** A router never changes: each call returns a new one, so a call whose result is dropped adds nothing.
- **A router can use another.** `use(other)` adds the routes of a finished router at that place, and a group around it gives them a path. The types count them as the router's own, its names and target kinds too. A group with a query, a target or a param in its path takes no `use`, because the other router was typed without them.
- **The app's HTTP layer serves the routes**, as [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#serve-the-routes) does. It reads them from `router` of the composition, those of [the root API](#the-root-api) and of the modules alike. For each request it matches the path, reads the target, has the Door check authentication, the policy and admission, and only then parses `query` and `body`, calls `input` and runs the action.

### Run a request

`defineDoor` takes the composition, the database that holds the gateway's tables, and the engine from `defineEngine`. Its `db` handle must reach the `gateway` schema that `gatewayTrack` prepared, with [a login of the server's own](#protect-the-gateway-tables).

```ts
import type { Kysely } from "kysely";

import { ENGINE_SCHEMA, catalogCommands, defineEngine } from "@thresholdkit/engine";
import { defineDoor, defineTenancy, defineComposition, instanceOnly } from "@thresholdkit/gateway";
import { createTenantStorage, instanceGate } from "@thresholdkit/postgres";
import { randomUUID } from "node:crypto";
import { z } from "zod";

// The app's database handle, its pool and the key that the request sent.
declare const db: Kysely<unknown>;
declare const pool: Parameters<typeof createTenantStorage>[0]["pool"];
declare const apiKey: string;

const tenancy = defineTenancy({ schema: z.null() });

const { engine, issue } = defineEngine({
  instanceGate,
  storage: createTenantStorage({ binding: tenancy.binding, pool, schema: ENGINE_SCHEMA })
});

const door = defineDoor({
  composition: defineComposition({ modules: [], structure: instanceOnly, tenancy }),
  db,
  engine,
  issue
});

const answer = await door.run({
  action: catalogCommands.ledger,
  credential: apiKey,
  input: async () => ({ input: {}, ok: true }),
  requestId: randomUUID(),
  target: null
});

if (answer.ok) {
  console.log(answer.notices, answer.result);
} else {
  console.log(answer.code);
}
```

The Door has three methods. Each takes `input` as a function, and calls it once, after the request has passed the steps below, so nothing reads a request that is refused.

- `act` runs a module action, or a [role](#manage-roles), [binding](#manage-role-bindings), [key](#manage-keys) or [ownership](#transfer-ownership) action of the gateway, named by `action`, on what `input` returns.
- `run` runs an engine command that reads, named by `action`: `catalog.read`, whose input is `{ version }` with `null` for the newest, or `catalog.ledger`, whose input is `{}`.
- `apply` runs `catalog.apply`. It parses what `input` returns as an apply request and returns the engine's messages. The transaction starts when the messages are read, so read them all. The request is read after the caller was admitted, so before the apply sends any progress, a dry run too, the Door looks up the key, the scope and the policy again, and once more before the commit. A caller that may no longer run it gets an `unauthorized` error, and what was applied rolls back. That lookup needs a second database connection. `onFailure`, when given, is told of an unexpected error as soon as the apply has ended, also when the messages are not read on. The messages still end with it.

`credential` is the API key, or `null`. `target` is `instance` or `<kind>:<id>`, such as `workspace:<uuid>`. Pass `null` only when the request named no target: the structure's `defaultScope` then applies, and a bad value never falls back to it. The call holds the key, so do not log it.

Every request first looks up the caller. When `db` uses a pool from `createPool`, that lookup is [prepared](https://github.com/thresholdkit/threshold/tree/main/packages/postgres#prepared-statements); read what that needs from a pooler.

`input` returns `ok({ input })`, or `nook({ code: "invalid_input" })` when the request has no input to give, such as a body that is not JSON. The answer then carries that as its result, with the notices, and the action does not run. What `input` throws, the method throws. This runs the `pages.create` action of the [example above](#declare-routes):

```ts
import { type Door, actionErrors } from "@thresholdkit/gateway";
import { nook, ok } from "@thresholdkit/utilities";

import { pageActions } from "./pages";

declare const door: Door;
declare const apiKey: string;
declare const body: string;

await door.act({
  action: pageActions.create.name,
  credential: apiKey,
  input: async () => {
    try {
      return ok({ input: JSON.parse(body) as unknown });
    } catch {
      return nook({ code: actionErrors.invalidInput.code });
    }
  },
  requestId: "request-1",
  target: null
});
```

A request passes these steps in order, and stops at the first refusal:

| Code                                                    | The request is refused because                                 |
| ------------------------------------------------------- | -------------------------------------------------------------- |
| `unauthenticated`                                       | the key is missing, malformed, unknown, revoked or expired     |
| `unknown_action`                                        | no module declares the action, or `run` cannot run the command |
| `target_missing`, `target_invalid`, `scope_unavailable` | there is no target, it is malformed, or it does not resolve    |
| `forbidden`                                             | the policy does not allow the caller                           |
| `tenant_required`                                       | an engine command targets a scope without a tenant             |
| `admission_denied`                                      | a module's admission check said no, with its `reason`          |

A request that passes returns `ok`, the `notices` of the admission checks and the `result` of the work. The result can itself be a failure, such as `invalid_input`: the input is parsed only after every step above.

### Add a scope kind

A scope kind is a level inside the instance, such as `workspace`. Add it to the structure. The structure's `resolve` turns each scope into a chain and a target. The chain starts with the scope itself and ends with the instance. The target says what a request acts on. The id that `resolve` receives may be any text a request sent: `resolve` checks it and puts the id as stored into the chain, because bindings and owners are matched against the scope's kind and id.

List the scope kinds outermost first, so `instance` comes first. A kind has at least one character, and no `:` or white space: a request names a scope as `<kind>:<id>`.

Let the server make a random UUID for each scope, and never take one from a request.

`createScopeKinds(["workspace"])` names the kinds: `scopeKinds.workspace` is `"workspace"`, `scopeKinds.instance` is always there, and `scopeKinds.all()` gives the instance first, then the names in the order written. That is the order `defineStructure` needs, outermost kind first, since writes lock the owners of scopes in it. The names `instance` and `all`, one name twice, and a list whose names are not written out, such as a `string[]`, do not compile. A migration writes a kind as a literal, because an applied migration never changes.

Here the app has no tenants, so every target has the tenant `null`, as in `instanceOnly`. A workspace that the app does not store cannot be resolved.

```ts
import type { Kysely } from "kysely";

import {
  createScopeKinds,
  defineOwnerStore,
  defineStructure,
  defineTenancy,
  defineComposition,
  defineModule
} from "@thresholdkit/gateway";
import { nook, ok } from "@thresholdkit/utilities";
import { z } from "zod";

const scopeKinds = createScopeKinds(["workspace"]);

const workspaces = defineStructure({
  membershipKind: scopeKinds.instance,
  resolve: async ({ db, scope }) => {
    if (scope.kind === scopeKinds.instance) {
      return ok({ resolution: { chain: [scope], target: { kind: "tenant", tenant: null } } });
    }

    // Stub for the example. A real one reads the app's table and returns the id as stored, or null.
    const id = z.uuid().safeParse(scope.id).success ? scope.id.toLowerCase() : null;

    return id === null
      ? nook({ code: "scope_unavailable" })
      : ok({
          resolution: {
            chain: [{ id, kind: scope.kind }, { kind: scopeKinds.instance }],
            target: { kind: "tenant", tenant: null }
          }
        });
  },
  scopeKinds: scopeKinds.all()
});

export const app = defineComposition({
  modules: [
    defineModule({
      name: "workspaces",
      // Stub for the example. A real store reads and changes the owner in its own table.
      owners: {
        [scopeKinds.workspace]: defineOwnerStore({
          ownedBy: async () => [],
          ownerOf: async () => null,
          transfer: async () => ok(),
          transferAll: async () => []
        })
      },
      scopeKinds: scopeKinds.all()
    })
  ],
  structure: workspaces,
  tenancy: defineTenancy({ schema: z.null() })
});
```

`scope_unavailable` is the code for a scope that cannot be resolved. Every scope kind except the instance needs an owner. So a module must declare the owner with `defineOwnerStore` for each such kind, here `workspace`. The store reads and changes who owns one scope kind, as [Transfer ownership](#transfer-ownership) describes. The instance has an owner store of its own, so a module does not declare one for it.

For a module that adds its own names to the database, see [Adding scope kinds and permissions](#adding-scope-kinds-and-permissions).

### Adding scope kinds and permissions

The gateway's own names live in `gatewayTrack`, the migration track to pass to `prepareStorage`. The database stores only scope kinds and permissions that a migration has added. A module adds its own in the migrations of its `track`, which run after the gateway's:

```ts
import type { Generated, Kysely } from "kysely";

import { GATEWAY_SCHEMA } from "@thresholdkit/gateway";

// Frozen with the migration: only the columns it writes.
type GatewayTables = {
  permissions: { name: string };
  role_permissions: { permission: string; role_id: string };
  roles: { id: Generated<string>; name: string; predefined: boolean; scope_kind: string };
  scope_kinds: { name: string };
};

export const up = async (db: Kysely<unknown>) => {
  const gateway = db.$extendTables<GatewayTables>().withSchema(GATEWAY_SCHEMA);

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

### Give a scope its own roles

A role without an owner can be used at every scope of its kind. A role that a scope owns grants permissions only when the request targets that scope or a scope inside it, and the role is bound on the target or on a scope that contains it. A binding elsewhere to such a role grants nothing. The database does not refuse that binding. A scope is named by its kind and its id. Two scopes can each have a role with the same name.

`createScopeRoles` inserts roles with their permissions, owned by one scope. Call it in the transaction that creates the scope, so that the scope never exists without its roles:

```ts
import type { Kysely } from "kysely";

import { accessPermissions, createScopeKinds, createScopeRoles } from "@thresholdkit/gateway";
import { randomUUID } from "node:crypto";

// Declared, not implemented here: the app's handle and its own insert.
declare const db: Kysely<unknown>;
declare const insertWorkspace: (a: { id: string; tx: Kysely<unknown> }) => Promise<void>;

const scopeKinds = createScopeKinds(["workspace"]);
const id = randomUUID();

await db.transaction().execute(async (tx) => {
  await insertWorkspace({ id, tx });
  await createScopeRoles({
    roles: [{ name: "auditor", permissions: [accessPermissions.catalogRead], scopeKind: scopeKinds.workspace }],
    scope: { id, kind: scopeKinds.workspace },
    tx
  });
});
```

The scope kind `workspace` must be in the database already, as [a module adds it](#adding-scope-kinds-and-permissions). An instance role cannot have an owner. The function is for the roles that the app gives every new scope, and marks them as predefined. It checks no caller, and it does not check that a permission applies at the role's kind. A permission that does not apply there grants nothing.

Write owned roles only after every replica runs a version that knows role owners, because an older one lets such a role grant wherever it is bound. The migration that added owners refuses to be reversed while a role has one.

### The root API

The root API is the routes that every server has, whatever its modules are, so a client that is given only a host can rely on them. The gateway declares it, and the composition holds it as `rootApi`: `app.rootApi.getRoutes()` lists its routes with their full paths. They are also the first routes in `router` of the composition, before those of the modules.

Every path of the root API starts with `/threshold/v1`: `threshold`, then the version of the root API. A module's routes start with their own version, `/v1/<module>`, so the two never meet, whatever a module is called. The root API and the modules' routes are versioned apart: a new version of one says nothing about the other.

| Route                                      | Action or operation  |
| ------------------------------------------ | -------------------- |
| `GET /threshold/v1/bindings`               | `bindings.list`      |
| `POST /threshold/v1/bindings`              | `bindings.grant`     |
| `DELETE /threshold/v1/bindings/:bindingId` | `bindings.revoke`    |
| `GET /threshold/v1/catalog`                | `catalog.read`       |
| `POST /threshold/v1/catalog/apply`         | `catalog.apply`      |
| `GET /threshold/v1/catalog/ledger`         | `catalog.ledger`     |
| `GET /threshold/v1/keys`                   | `keys.list`          |
| `POST /threshold/v1/keys`                  | `keys.create`        |
| `POST /threshold/v1/keys/revoke`           | `keys.revoke`        |
| `POST /threshold/v1/ownership/transfer`    | `ownership.transfer` |
| `GET /threshold/v1/roles`                  | `roles.list`         |
| `POST /threshold/v1/roles`                 | `roles.create`       |
| `DELETE /threshold/v1/roles/:roleId`       | `roles.delete`       |

No path names a scope: the request gives its target beside the path. The body of a `POST` is the action's input, and a `DELETE` takes its input from the path. `keys.revoke` is a `POST` because it takes `takeOver`, and a revoked key stays stored.

The catalog's three routes run operations of the catalog, which the gateway describes as it does actions: each has a `name`, a `class`, `input` and `output` schemas and `errors`. They are routed like actions, and the server has the Door run them as commands of the engine: `run` for the two reads and `apply` for an apply. The output of `catalog.apply` is what one line of its answer holds. `matchRoute` tells the route of an action from the route of an operation.

The gateway declares the root API in two places. `defineComposition` writes out what each name runs, and `defineRootApi` gives each name its method and path, in groups as [a module's router](#declare-routes) has them: `/threshold`, the version, then the part. The version is the current one of `rootApiVersions`, so no caller of `defineRootApi` gives it. The root API is built in: the gateway does not export `defineRootApi`, so an app cannot replace it.

- **A new action or catalog operation** needs a line in `defineComposition`, or the gateway does not compile, and its route in `defineRootApi`, or a test fails.
- **Two names that are swapped** do not compile.

This covers which actions and operations the root API runs, not the shapes of requests and answers. Those are the schemas that the actions and the operations have.

`access` of the composition holds the actions, so code takes a name, an input or an output schema from there instead of typing it:

```ts
await door.act({
  action: app.access.keys.create.name,
  credential: apiKey,
  input: async () => ({ input: { name: "ci", roleId }, ok: true }),
  requestId: randomUUID(),
  target: null
});
```

### Manage roles

The Door's `act` runs three role actions of the gateway. No module declares them.

| Action         | Input                              | Who may run it           | What it does                       |
| -------------- | ---------------------------------- | ------------------------ | ---------------------------------- |
| `roles.create` | `{ name, scopeKind, permissions }` | holder of `roles:manage` | adds a role and returns its `id`   |
| `roles.delete` | `{ roleId }`                       | holder of `roles:manage` | deletes a role of the target       |
| `roles.list`   | `{}`                               | open                     | returns `roles` the caller may see |

`roles:manage` applies at the instance and at the structure's `membershipKind`, the kind of scope that a new owner must already belong to. It may be the instance itself. A role of that kind which already stores `roles:manage` was ignored until now and starts to grant it, so check such roles before upgrading.

`roles.create` makes an instance role at the instance, and a role of any other kind at the membership scope, which then owns it. When the membership kind is the instance, such a role has no owner. A creator gives only permissions that it holds at the target. An owner of the target, or of a scope that contains it, may give every permission that applies at the role's kind. A role cannot be changed after it is created. A name has 1 to 64 characters, with no control or format character, no unpaired surrogate and no space at either end.

`roles.delete` deletes only a role that the target owns, or at the instance a role without an owner. A predefined role can be deleted too.

A revoked key, a removed binding or lost ownership does not stop a `roles.create` or `roles.delete` that has already passed the policy. A role created that way gives nobody access, because nothing is bound to it yet.

`roles.list` returns roles of the structure's scope kinds, with their permissions:

- every role without an owner, except instance roles;
- instance roles, to a caller that owns the instance or has a role bound at it;
- the roles that the scopes in the target's chain own, so another scope's roles never appear.

Below the instance, the [open policy](#add-an-action) lets only a caller related to the chain run the list. Such a caller sees the roles of every scope in it, also of the scopes that contain the one it is bound on.

The list has no pages. The actions fail with these codes, besides `invalid_input`:

| Code                        | Why                                                         |
| --------------------------- | ----------------------------------------------------------- |
| `kind_mismatch`             | a role of this kind is not created at this target           |
| `unknown_permission`        | no module declares a permission, and it is not built in     |
| `permission_not_applicable` | a permission does not apply at the role's kind              |
| `escalation`                | the caller may not give a permission it does not hold       |
| `conflict`                  | the same owner, or no owner, already has this name and kind |
| `role_not_found`            | the target has no such role, also when another scope has it |
| `role_in_use`               | a binding names the role                                    |

### Manage role bindings

A binding gives a subject a role at one scope. The Door's `act` runs three binding actions, which no module declares. Each works at the request's target only: none takes a scope in its input.

| Action            | Input                 | Who may run it              | What it does                         |
| ----------------- | --------------------- | --------------------------- | ------------------------------------ |
| `bindings.grant`  | `{ roleId, subject }` | holder of `bindings:manage` | binds the role and returns the `id`  |
| `bindings.list`   | `{}`                  | holder of `bindings:manage` | returns the `bindings` of the target |
| `bindings.revoke` | `{ bindingId }`       | holder of `bindings:manage` | removes a binding of the target      |

`bindings.grant` takes a role of the target's kind that has no owner, or that the target or a scope containing it owns. The caller must hold every permission of the role at the target. Owning a scope gives the permissions that apply there and inside it, and no more. A role that holds a permission which no module declares any more cannot be granted.

`subject` is `key:<id>` or `user:<id>`. A key must exist and be neither revoked nor expired. The gateway does not check that a user exists. `createKeySubject` and `createUserSubject` build the two kinds, and `isKeySubject` and `isUserSubject` tell them apart.

`bindings.revoke` needs the same permissions as granting the role, except that a permission which no module declares any more, or which does not apply at the target's kind, does not count.

A grant locks the rows of the caller's key and of the receiving key, so it waits for a revocation of either that is under way. A grant at the instance locks the instance owner's row first, and then reads the caller's permissions again. The caller's key that is already revoked or expired when the request arrives is `unauthenticated`, and one that is revoked or expires while the grant waits for its lock is `forbidden`. A receiving key that is revoked or expired, at either time, is `subject_not_found`. Whether a key is live is judged once, when its row is locked: a key that expires while the grant waits for that lock can neither grant nor receive, but a later wait in the same write does not check it again. A revoked key, a removed binding or lost ownership does not stop a `bindings.revoke` that has already passed the policy. Below the instance, a removed binding or lost ownership also does not stop a grant that has.

`bindings.list` returns each binding's `id`, `roleId` and `subject`, and has no pages. The actions fail with these codes, besides `invalid_input`:

| Code                | Why                                                            |
| ------------------- | -------------------------------------------------------------- |
| `forbidden`         | the caller lacks the permission, or a grant's key was revoked  |
| `role_not_found`    | no such role can be used here, also when another scope owns it |
| `kind_mismatch`     | the role is of another kind than the target                    |
| `escalation`        | the role holds a permission the caller does not hold           |
| `subject_not_found` | the key in `subject` is unknown, revoked or expired            |
| `conflict`          | the subject already has this role at the target                |
| `binding_not_found` | the target has no such binding, also when another scope has it |

### Manage keys

The Door's `act` runs three key actions, which no module declares.

| Action        | Input                          | Who may run it                                | What it does                                   |
| ------------- | ------------------------------ | --------------------------------------------- | ---------------------------------------------- |
| `keys.create` | `{ name, roleId, expiresAt? }` | holder of `keys:manage` and `bindings:manage` | adds a key with one role at the target         |
| `keys.list`   | `{}`                           | holder of `keys:manage`                       | returns the `keys` bound at exactly the target |
| `keys.revoke` | `{ keyId, takeOver? }`         | open, with the rules below                    | revokes a key                                  |

`keys.create` returns the key's `id` and the `key` itself. This is the only time the key can be read: the gateway stores its hash and its last four characters. Do not log the output. The role and the caller's permissions are checked as in [`bindings.grant`](#manage-role-bindings), and the key and its binding are written together, or not at all. A name has 1 to 100 characters, with no control or format character, no unpaired surrogate and no space at either end. `expiresAt` is a UTC time such as `2030-01-01T00:00:00Z`, judged on the database's clock. Without it the key does not expire. A key that expires can make a key that lives longer.

`keys.list` returns each key's `id`, `name`, `lastFour`, `createdAt`, `expiresAt` and `revokedAt`, revoked keys too, and has no pages. `lastFour` is null for a key that the gateway did not make.

Every caller may revoke its own key. Below the instance, the [open policy](#add-an-action) still asks the caller to be related to the target, so a key that has no relation to the target revokes itself by naming the instance as the target. The instance owner may revoke any key that owns no scope, also one bound to a scope that no longer resolves. Anyone else needs, for another key:

- `keys:manage` at the target;
- below the instance, a binding of the key at exactly the target; at the instance, any key will do;
- for every binding of the key, at the scope of that binding: `keys:manage`, and what [`bindings.revoke`](#manage-role-bindings) asks for. A scope that no longer resolves gives `forbidden`.

A key without bindings can therefore be revoked only at the instance. A key that owns a scope is not revoked: give the scope another owner first, or have the instance owner take over. Revoking a revoked key succeeds.

`takeOver: true` is for a key that has to stop at once, such as a leaked one. Only the instance owner may send it: anyone else gets `forbidden`, also for their own key. Every scope that the key owns, of every kind, moves to the instance owner and the key is revoked, in one transaction: all of it happens, or nothing. It also moves the scopes of a key that is revoked already. The instance owner's own key is still not revoked: replace it with [`recoverOwner`](#recover-ownership).

A successful `keys.revoke` answers `{ transferred }`, the scopes that moved, each as `{ kind, id }`. Without `takeOver` it is empty. Postgres may end a `takeOver` with a deadlock error when other writes move the same scopes. Nothing has changed then, so run it again.

A key can be bound at a scope that its own scope's managers have no say in, and they are then refused. They remove the key's bindings at their scope with `bindings.revoke`, which ends its access there.

A binding added at the very moment of a revocation does not stop it: the key is revoked. A revoked key, a removed binding or lost ownership does not stop a `keys.revoke` that has already passed its checks. With `takeOver`, the instance owner and its key are checked again under the locks.

The actions fail with these codes, besides `invalid_input`, and `keys.create` also with `role_not_found`, `kind_mismatch` and `escalation` as `bindings.grant` does:

| Code             | Why                                                                          |
| ---------------- | ---------------------------------------------------------------------------- |
| `forbidden`      | the caller lacks a permission, or its key was revoked while a write waited   |
| `escalation`     | the key holds a permission that the caller does not                          |
| `expiry_in_past` | `expiresAt` is not ahead of the database's clock                             |
| `key_not_found`  | there is no such key, or it is not bound at the target                       |
| `owner_key`      | the key owns a scope, or `takeOver` names the instance owner's own key       |
| `ownership_busy` | a write got past the locks of a `takeOver`. Nothing changed, so run it again |

### Transfer ownership

The Door's `act` also runs `ownership.transfer`, which gives the target scope a new owner: `{ to }`, a subject such as `key:<id>`. The scope's owner, the owner of a scope that contains it and the instance owner may run it. The new owner must hold a role both at the target and at its membership scope, or own that scope. A key that becomes an owner must be live and have no expiry. For now a user cannot become the owner of anything, because nobody can yet prove to be that user: a `user:` subject that is a member is `owner_inactive`, and one that is not is `owner_not_member`, here and in `checkNewOwner`. A user who already owns a scope stays its owner. Scopes inside the target that the old owner owns move with it, and those of other owners stay. The old owner keeps its role bindings and nothing is granted.

| Code                | Why                                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------- |
| `same_owner`        | `to` already owns the target                                                                 |
| `owner_changed`     | the target or a containing scope changed hands while the transfer ran, or has no owner       |
| `owner_not_member`  | `to` holds no role at the target or at its membership scope                                  |
| `owner_inactive`    | `to` is a user with a role at both, or a key that does not exist, was revoked or has expired |
| `owner_key_expires` | `to` is a key with an expiry                                                                 |
| `ownership_busy`    | `to` joined or left the instance while the transfer ran. Nothing changed, so run it again    |
| `forbidden`         | the caller's key was revoked, or it lost its ownership, while the transfer waited            |

A module's owner store does the writing, in the gateway's transaction:

- `transfer` gives one scope to `to` if `from` still owns it, and otherwise returns `owner_changed`. The gateway also calls it with the same `from` and `to`, to lock a row until the transaction ends.
- `ownedBy` returns the ids of the scopes of the store's kind that any of `subjects` owns.
- `transferAll` gives `to` every scope of the store's kind that any of `previousOwners` owns, and returns their ids. With `within`, only the scopes inside that scope move. Match it by its `kind` and its `id` together, because ids may repeat across kinds, and return `[]` for a scope that cannot contain the store's kind. `within: null` means everywhere. Never ignore `within`.

`defineOwnerStore` also gives `transferAll` the store's own `ownedBy`, for a store that has to read what the previous owners own before it writes, such as one under row level security that writes only rows named by id. The write still checks the previous owner, because a workspace may have changed hands since the read:

```ts
import type { Kysely } from "kysely";

import { defineOwnerStore } from "@thresholdkit/gateway";
import { anyOf, arrayAgg } from "@thresholdkit/postgres";
import { ok } from "@thresholdkit/utilities";

const scoped = (db: Kysely<unknown>) => db.$extendTables<{ workspaces: { id: string; owner: string } }>();

const workspaceOwners = defineOwnerStore({
  ownedBy: async ({ db, subjects }) => {
    const { workspaceIds } = await scoped(db)
      .selectFrom("workspaces")
      .select((eb) => arrayAgg(eb.ref("id")).as("workspaceIds"))
      .where("owner", "=", anyOf(subjects))
      .executeTakeFirstOrThrow();

    return workspaceIds;
  },
  // Stubs for the example.
  ownerOf: async () => null,
  transfer: async () => ok(),
  transferAll: async ({ ownedBy, previousOwners, to, tx, within }) => {
    // Nothing but the instance contains a workspace.
    if (within !== null) {
      return [];
    }

    const ids = await ownedBy({ db: tx, subjects: previousOwners });
    const { workspaceIds } = await scoped(tx)
      .with("moved", (db) =>
        db
          .updateTable("workspaces")
          .set({ owner: to })
          .where("id", "=", anyOf(ids))
          .where("owner", "=", anyOf(previousOwners))
          .returning("id")
      )
      .selectFrom("moved")
      .select((eb) => arrayAgg(eb.ref("id")).as("workspaceIds"))
      .executeTakeFirstOrThrow();

    return workspaceIds;
  }
});
```

`subjects` and `previousOwners` are lists, and an empty one matches nothing. A recovery passes every owner it takes over from, which can be more than the 65,535 parameters that a PostgreSQL statement can have. So send the list as one array parameter, in Kysely `.where("owner", "=", anyOf(previousOwners))` with `import { anyOf } from "@thresholdkit/postgres";`, and not as `.where("owner", "in", previousOwners)`. `.where("owner", "=", previousOwners)` also compiles, but it works for one owner only, so test a store with several.

List `scopeKinds` from the outermost kind to the innermost: a transfer moves the kinds listed after the target's.

An action of a module that creates a scope asks `context.checkNewOwner` about the first owner, inside its transaction and before the inserts. The action must run at the new scope's parent. `checkNewOwner` locks the owner rows of the target and of every scope that contains it, so that a transfer of any of them runs before or after the insert. The instance itself is locked only when the new owner is bound at the instance or owns it.

Once those rows are locked, `checkNewOwner` asks the action's policy again. A caller that no longer passes it gets `forbidden`, for example after it has handed on the scope that let it in. Ownership of a scope named only in `memberOf` does not count.

`memberOf` names the existing scopes that the owner must belong to, and only those are checked for membership. To apply the same membership rule as a transfer, `memberOf` has to include the membership scope, which the structures in this README declare as the instance.

A create whose `memberOf` names two scopes of one kind can deadlock with a transfer of a scope that contains both, when the action's own chain does not pass through that scope. The create locks the two rows in id order. The transfer locks them in the order that the module's `transferAll` uses, so each can wait for the other. Postgres aborts one side with `40P01`. Nothing is half written, and the call can be run again.

`writeTransaction` runs a transaction that commits only when its result is `ok`:

```ts
const created = await writeTransaction({
  db: context.db,
  run: async (tx) => {
    const checked = await context.checkNewOwner({ memberOf: [{ kind: INSTANCE_KIND }, workspace], owner, tx });

    if (!checked.ok) {
      return checked;
    }

    await insertBoard({ owner, tx });

    return ok();
  }
});
```

### Create the first owner

`bootstrapOwner` makes the instance's first owner. [`startServer`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#the-first-owner) and the setup call it for you. To call it yourself, call it at startup, after `prepareStorage`, on a connection of the [login that owns the tables](#protect-the-gateway-tables). Postgres refuses the server's login with `42501`, before anything is written or delivered:

```ts
const result = await bootstrapOwner({
  db,
  deliver: async (key) => {
    // A failure that you expect can be returned with `nook()`, such as `nook({ code: "store_refused" })`.
    // Written whole beside the target, flushed to disk, and renamed over it. A name of its own, so a file left by a
    // crash is no obstacle. The directory is flushed too, so the rename itself survives a crash.
    const temporary = `${keyFile}.${randomUUID()}.tmp`;
    await writeFile(temporary, key, { flag: "wx", flush: true, mode: 0o600 });
    await rename(temporary, keyFile);
    const directory = await open(dirname(keyFile));

    try {
      await directory.sync();
    } finally {
      await directory.close();
    }

    return ok();
  },
  seedKeyHash: null
});
```

Here `open`, `rename` and `writeFile` come from `node:fs/promises`, `dirname` from `node:path`, `randomUUID` from `node:crypto` and `ok` from `@thresholdkit/utilities`. Replacing a file at `keyFile` is safe as long as the path serves one database: `deliver` runs only while the instance has no owner, so an older file holds a key that does not work.

| Result                            | What happened                                                        |
| --------------------------------- | -------------------------------------------------------------------- |
| outcome `minted`                  | a new key owns the instance, and `deliver` received it               |
| outcome `seeded`                  | the seed key owns the instance                                       |
| outcome `already_bootstrapped`    | the instance has an owner, and nothing was written                   |
| failure `root_key_output_missing` | there is no owner, no `seedKeyHash` and `deliver` is null            |
| failure `seed_key_inactive`       | the key with `seedKeyHash` was revoked, has expired or has an expiry |
| failure `root_key_not_delivered`  | `deliver` returned a failure, which is `failure`; nothing is stored  |

The three outcomes are the values of `bootstrapOutcomes`, such as `bootstrapOutcomes.minted`.

Any number of processes may call it at once: one makes the owner, and the others get `already_bootstrapped`.

- **A new key:** `deliver` is called once, with the only copy of the key, before the transaction commits. It must not log it. `deliver` must return only once the key is stored durably, because after the commit no other copy exists and the next start does not make a new one. It returns `ok()` once it has, or `nook()` when it could not: then nothing is stored, and `bootstrapOwner` returns `root_key_not_delivered` with your failure as `failure`, typed as you returned it. Return the failures that you expect. A throw is taken for a bug: nothing is stored either, and the error is thrown on. If the commit fails after `deliver`, the key may or may not have been stored: the reply to a commit can be lost. Keep the delivered key until you have tried it, or until the next start answers: `already_bootstrapped` leaves it in place, and `minted` delivers a new one.
- **A time limit:** `deliver` must end. Other first starts wait while it runs, and no timeout applies by default. If it does more than write a file, such as calling a secret store, give it a time limit of its own.
- **A seed key:** pass `seedKeyHash`, the SHA-256 digest of a key that the operator made, and `deliver` is not called. It is 32 bytes: `printf %s "$KEY" | sha256sum` prints it in hex, to be read with `Buffer.from(hex, "hex")`. Do not use `echo`, which adds a newline: the wrong digest makes a key that nobody has the owner, and changing the digest later does not correct it. The key itself must be `th_sk_` followed by 43 characters from `A-Z`, `a-z`, `0-9`, `_` and `-`, such as 32 random bytes in base64url. The gateway sees only the digest, so it cannot check this, and it refuses a request whose key has another form.

Once there is an owner, `seedKeyHash` is ignored: changing it does not move the ownership. `already_bootstrapped` also returns `seedKeyIgnored`. It is `true` when you pass a `seedKeyHash` whose key does not own the instance, because another key owns it or no key has that hash. It is `false` when you pass no `seedKeyHash`, or when its key owns the instance, even if that key is now revoked or expired.

`readInstanceOwner({ db, seedKeyHash })` only reads: `{ hasOwner: false }`, or `{ hasOwner: true, seedKeyIgnored }`. It also works with the server's login.

### Recover ownership

`recoverOwner` is the way back in when the instance owner's key is lost, unusable or has leaked. The [`recover`](https://github.com/thresholdkit/threshold/blob/main/packages/setup-kit/README.md#recover-the-owner) of a setup command calls it, and writes the key to a file. It asks for no caller: whoever holds the [login that owns the tables](#protect-the-gateway-tables) is the authority. That login must also reach the tables of your owner stores, and no row level security may apply to it there. With the server's login, Postgres refuses with `42501` and nothing changes. Call it on an instance whose tables are up to date, with the servers running or stopped:

```ts
const result = await recoverOwner({ composition: app, db, deliver, revokeOthers: true });
```

It makes a new key without bindings, makes it the instance owner, and moves to it every scope that the old owner held. The old owner may be a user, a revoked key or a key that is gone. With `revokeOthers`, it also moves to the new key what every live key bound at the instance owns, and revokes those keys and the old owner's.

| Result                           | What happened                                                                          |
| -------------------------------- | -------------------------------------------------------------------------------------- |
| success                          | `transferred` lists the scopes that moved, `revoked` the ids of the keys revoked       |
| failure `not_bootstrapped`       | the instance has no owner yet; use [`bootstrapOwner`](#create-the-first-owner)         |
| failure `ownership_busy`         | a write got past the locks. Nothing changed and nothing was delivered, so run it again |
| failure `root_key_not_delivered` | `deliver` returned a failure, which is `failure`. Nothing changed                      |

**What stays alive after a leak:**

- Keys bound below the instance are kept, also those that a leaked key created, and so is what they own. Review them with `keys.list` at each scope and revoke the ones you did not make.
- A key can own a scope without having any binding, so `keys.list` does not show it. Check the owner of every scope in your owner tables, move any that you do not expect with [`ownership.transfer`](#transfer-ownership), then revoke that key with `keys.revoke` and its id. With `takeOver: true` one call does both, and moves the scopes to the instance owner.
- Without `revokeOthers`, nothing is revoked. The old owner's key keeps working with the roles it is bound to, and so does every other key.
- Role bindings of users are not changed.

`deliver` is as in [`bootstrapOwner`](#create-the-first-owner): it is called once, with the only copy of the key, as the last step before the commit. It returns `ok()` or `nook()` as there: after a failure nothing has changed, and `recoverOwner` returns `root_key_not_delivered` with it as `failure`. A throw changes nothing either, and is thrown on. While it runs, the transaction holds the instance owner's row: grants and key creation at the instance wait behind it, and so do transfers of the instance and any transfer or creation whose new owner is bound at it. No timeout applies by default, so give it a time limit of its own. If the commit fails after `deliver`, the recovery may or may not have happened. Keep the delivered key until you have tried it.

Postgres may abort a recovery with a deadlock error (`40P01`) when it meets other writes. Nothing is half done then, and running it again works.

### Protect the gateway tables

`gatewayTrack` turns on row level security for the tables of the `gateway` schema. Each query of the gateway names the rows that it works with, and Postgres shows it no others, so a query that forgets a condition cannot reach the rows of another caller or scope. A query that names no row of a table fails.

Row level security does not apply to the owner of a table, to a superuser or to a login with `BYPASSRLS`. **A server that connects with such a login is not protected.** [`startServer`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#the-login-that-serves) warns about such a login or refuses to start, as your app states; `createThreshold` does not check it. Use two logins:

- **The owner of the tables** migrates with `prepareStorage`, and runs `bootstrapOwner` and `recoverOwner`.
- **The server's login** serves requests: `defineDoor`, its actions and `createScopeRoles`.

The server's login needs these rights, and no more. Here `threshold_owner` owns the tables and `threshold_server` is the server's login:

```sql
grant usage on schema gateway, engine, threshold_migrations to threshold_server;
grant select, insert, update, delete on all tables in schema gateway, engine to threshold_server;
grant select on all tables in schema threshold_migrations to threshold_server;
```

The rights on `threshold_migrations`, the migration ledger, are for a server that reads it with its own login. [`startServer`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#what-a-start-does-to-the-database) does when that is the only login it is given, with `AUTO_MIGRATE` on or off. Grant rights on your own schemas too. A grant covers the tables that exist, so run these again after a migration that adds one. [`setup`](https://github.com/thresholdkit/threshold/blob/main/packages/setup/README.md) does all of this, and takes the schemas from the tracks of your composition.

The package exports no way to name rows, so your server reads the gateway tables through its functions and not through queries of its own.

`prepareStorage` compares the row level security of the schema with what this version expects, and refuses with `row_security_mismatch` when a policy is missing, changed or added, when a table has it off, or when the schema has a table of another origin. It repairs nothing.

**When you upgrade** a database that has the gateway tables:

- A server of an earlier version names no rows, so once the migration has run, every one of its requests fails, unless it connects with a login that is not protected. To go back to an earlier version, reverse the migration first: the earlier version starts on the newer database, and then fails.
- The migration locks the tables, and can deadlock with servers that run beside it. Postgres then cancels it (`40P01`) or a request. A cancelled migration has changed nothing: run it again, or stop the servers first.

### Add tenants

A tenant is the value that keeps one customer's data apart. The tenancy gives its schema and `separatedBy`, which says how tenants are kept apart:

- `binding` routes a transaction to one tenant's storage.
- `fields` lists the tenant fields that the binding reads, with one `true` for each. The compiler refuses a missing, unknown, repeated, optional or non-string field, and names it.
- `scoping` names the tracks that run once per tenant.

The binding and the scoping come from `@thresholdkit/postgres`. This example declares them, and the app implements them. Build `fields` and `binding` from the same source: the compiler cannot see a binding that ignores a listed field.

The structure's target carries a tenant that the same schema parses. The structure and the tenancy must use the same schema output, or the composition does not compile.

```ts
import type { Kysely } from "kysely";

import {
  createScopeKinds,
  defineOwnerStore,
  defineStructure,
  defineTenancy,
  defineComposition,
  defineModule,
  targetKinds
} from "@thresholdkit/gateway";
import {
  type LockKey,
  type TenantBinding,
  componentTenancies,
  defineComponentDescriptor,
  defineTenantBinding,
  defineTrackScoping
} from "@thresholdkit/postgres";
import { nook, ok } from "@thresholdkit/utilities";
import { z } from "zod";

const workspaceSchema = z.strictObject({ workspaceId: z.uuid() }).readonly().brand<"Workspace">();

// Declared, not implemented here. The app routes a transaction to one workspace, and names its catalog lock.
declare const bindWorkspace: TenantBinding<Readonly<{ workspaceId: string }>>["bind"];
declare const workspaceCatalogLock: (tenant: Readonly<{ workspaceId: string }>) => LockKey;
// Reads the app's table and returns the id as stored, or null.
declare const findWorkspaceId: (a: { db: Kysely<unknown>; id: string }) => Promise<string | null>;

export const tenancy = defineTenancy({
  schema: workspaceSchema,
  separatedBy: {
    binding: defineTenantBinding({ bind: bindWorkspace, catalogLock: workspaceCatalogLock }),
    fields: { workspaceId: true },
    scoping: defineTrackScoping({
      // The track that holds the policies. It runs first, and its name starts with `tenancy_`.
      track: defineComponentDescriptor({
        name: "tenancy_workspace",
        provider: { getMigrations: async () => ({}) },
        schema: "tenancy_workspace",
        tenancy: componentTenancies.instance
      }),
      wrapMigrations: (provider) => provider
    })
  }
});

const scopeKinds = createScopeKinds(["workspace"]);

const workspaces = defineStructure({
  membershipKind: scopeKinds.instance,
  resolve: async ({ db, scope }) => {
    if (scope.kind === scopeKinds.instance) {
      return ok({ resolution: { chain: [scope], target: { kind: targetKinds.instance } } });
    }

    const tenant = workspaceSchema.safeParse({ workspaceId: await findWorkspaceId({ db, id: scope.id }) });

    return tenant.success
      ? ok({
          resolution: {
            chain: [{ id: tenant.data.workspaceId, kind: scope.kind }, { kind: scopeKinds.instance }],
            target: { kind: targetKinds.tenant, tenant: tenant.data }
          }
        })
      : nook({ code: "scope_unavailable" });
  },
  scopeKinds: scopeKinds.all()
});

export const app = defineComposition({
  modules: [
    defineModule({
      name: "workspaces",
      owners: {
        [scopeKinds.workspace]: defineOwnerStore({
          ownedBy: async () => [],
          ownerOf: async () => null,
          transfer: async () => ok(),
          transferAll: async () => []
        })
      },
      scopeKinds: scopeKinds.all()
    })
  ],
  structure: workspaces,
  tenancy
});
```

### When a composition is refused

The gateway refuses a composition in two places.

**At compile time**, the types reject a composition whose parts do not fit. The line marked `@ts-expect-error` below is refused: its module uses `region`, a scope kind that the structure `instanceOnly` does not have.

**At load time**, the checks run when the composition is defined. They add checks the types cannot make, such as two modules with the same name, and repeat three type rules: a module's name and its action prefixes, which may reach the gateway typed as `string`; the owner of every scope kind, since a list of modules that a condition builds is typed as if it held every branch; and the owner of the instance, which a module's owner would replace. They throw a `TypeError` that names every problem.

Only the types check the rest: the routes, the kinds that a module uses, owns and gives its permissions, the permissions that its actions need and the statuses of its errors. So write these as literals. A permission that an action needs and no module declares is held by nobody, so the action is refused to every caller. Here two modules have the same name:

```ts
import {
  createScopeKinds,
  defineOwnerStore,
  defineComposition,
  defineTenancy,
  defineModule,
  instanceOnly,
  INSTANCE_KIND
} from "@thresholdkit/gateway";
import { ok } from "@thresholdkit/utilities";
import { z } from "zod";

const tenancy = defineTenancy({ schema: z.null() });
const scopeKinds = createScopeKinds(["region"]);

const regions = defineModule({
  name: "regions",
  owners: {
    [scopeKinds.region]: defineOwnerStore({
      ownedBy: async () => [],
      ownerOf: async () => null,
      transfer: async () => ok(),
      transferAll: async () => []
    })
  },
  scopeKinds: scopeKinds.all()
});

// @ts-expect-error: the structure has no `region` kind, so the composition does not compile.
defineComposition({ modules: [regions], structure: instanceOnly, tenancy });

try {
  defineComposition({
    modules: [
      defineModule({ name: "workspaces", scopeKinds: [INSTANCE_KIND] }),
      defineModule({ name: "workspaces", scopeKinds: [INSTANCE_KIND] })
    ],
    structure: instanceOnly,
    tenancy
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
}
// The composition is invalid: more than one module is named "workspaces".
```

The load-time messages are below.

- `the structure must list scope kind "instance" first`
- `the structure has scope kind "work:space", which no request can name`
- `more than one module is named "workspaces"`
- `more than one action is named "workspaces.create"`
- `more than one permission is named "workspaces:create"`, also for a built-in permission such as `keys:manage`
- `more than one migration track is named "workspaces"`, also for the built-in tracks `engine` and `gateway`
- `more than one migration track uses the database schema "workspaces"`
- `more than one module declares the owner of scope kind "workspace"`
- `a module declares the owner of scope kind "instance", which the gateway already owns`
- `no module declares the owner of scope kind "workspace"`
- `module name "roles/:x" is not one plain path segment`
- `action "keys.list" uses a name reserved for the gateway`
- `action "pages.list" has a blank summary`

**In a test**, check what neither of the two sees: that every schema of a route holds only what JSON can carry and accepts its own `.meta` examples. An app that serves its API document stops at start on a schema that the document cannot describe. A date, a `bigint` and `undefined` are [not among them](https://github.com/thresholdkit/threshold/blob/main/packages/docs/README.md#the-documents).

## Requirements

- Node.js 26.10 or later, the minimum in the repository's `engines` field.
- Zod 4 is a dependency and is installed with this package.
- PostgreSQL 15 or later for `gatewayTrack`. Prepare it with `prepareStorage` from `@thresholdkit/postgres` before any access table is used, with [two database logins](#protect-the-gateway-tables). The track also seeds the `instance` scope kind, five permissions and three predefined roles (`admin`, `migrator`, `viewer`).
- `ok`, `nook` and `createCommands` come from `@thresholdkit/utilities`, tenant types from `@thresholdkit/postgres`, and the HTTP statuses from `@thresholdkit/routes`. Install all three in the app, and `@thresholdkit/engine` to create the engine that the Door uses.

## Integration tests

The `*.integration.test.ts` files run the track, the caller lookup and the Door against PostgreSQL, the last two with a login that does not own the tables. From the repository root, run `vp run test:integration` with Docker running: it starts its own PostgreSQL 15 and 18 containers.

`callerReader.benchmark.ts` times the caller lookup among 100 and among 100,000 keys: run `vp run test:benchmark`.

## Related packages

- [`@thresholdkit/engine`](https://www.npmjs.com/package/@thresholdkit/engine)
- [`@thresholdkit/migration-protocol`](https://www.npmjs.com/package/@thresholdkit/migration-protocol)
- [`@thresholdkit/postgres`](https://www.npmjs.com/package/@thresholdkit/postgres)

## License

AGPL-3.0-only. See [LICENSE](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/LICENSE). The repository is [github.com/thresholdkit/threshold](https://github.com/thresholdkit/threshold).
