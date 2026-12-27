# @thresholdkit/routes

Declares the HTTP routes of an app, each running one action, and checks them in the types: the path, the method, what the route reads and what it answers. [`gateway`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md) binds the router to its own actions, so an app imports `createRouter` from there.

**Status:** pre-1.0. APIs can change before 1.0.

## Install

An app that only declares routes gets this package with `gateway`. Install it yourself to read a declared route, as a server does:

```sh
npm install @thresholdkit/routes
```

## Use

`createRouterFactory` gives the `createRouter` of one kind of action. A kind of action is anything with a `name`, a `class`, an `input` and an `output` schema. `defineRoutedAction` gives one back with its exact type, so that the router knows its class.

The example takes its name from `createCommands` of `@thresholdkit/utilities`, which an app installs for that: `npm install @thresholdkit/utilities`.

```ts
import { createRouterFactory, defineRoutedAction, type RoutedAction } from "@thresholdkit/routes";
import { createCommands } from "@thresholdkit/utilities";
import { z } from "zod";

const actionClasses = { read: "read" } as const;
const statusCommands = createCommands("status", ["ping"]);

const ping = defineRoutedAction({
  class: actionClasses.read,
  input: z.strictObject({}),
  name: statusCommands.ping,
  output: z.strictObject({ up: z.boolean() })
});

const createRouter = createRouterFactory<RoutedAction, typeof actionClasses.read>();

export const router = createRouter((routes) => routes.get("/", ping));
```

A router takes the routes of a finished one with `use`, at the place where it is called, so routes can be written apart from one another. A group gives them a path:

```ts
export const api = createRouter((routes) => routes.group("/status", (status) => status.use(router)));
```

The types count the methods and paths of the used router under that path, so a route that is declared twice does not compile, also across the two. A used router was typed without knowing what is around it, so a group with a query, a target or a param in its path does not take `use`.

To bind the router to your own kind of action, give its type to `createRouterFactory`, with the class of an action that a `GET` route may run. What a router collects is a `CollectedRouter`, whose `getRoutes()` lists its routes. The [README of `gateway`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md) says what a route can declare.

## Tests

The router is tested with the actions of the gateway, which binds it:

```sh
vp test --project gateway
```

What `defineRoutedAction` gives is checked there in the types, which `vp check` compiles.

## Related packages

- [`gateway`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md) declares actions, modules and their routes.
- [`utilities`](https://github.com/thresholdkit/threshold/blob/main/packages/utilities/README.md) has the types that the checks are made of.

## License

[AGPL-3.0-only](./LICENSE)
