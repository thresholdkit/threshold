# Names in code

Actions, permissions, scope kinds, schemas and error codes are known to the program by a name, such as `"pages.create"`. A name typed a second time can be misspelled, survives a rename unnoticed, and cannot be followed in an editor. So a name is written once, and everything else refers to it.

## The pattern

1. **Declare the short names once**, as data, with the helper for their kind.
2. **Let the helper build the full name.** It adds the prefix, at runtime and in the types, so the full name stays a literal type.
3. **Refer to the member**, never to the string: `pagePermissions.create`, not `"pages:create"`.
4. **Pass the thing itself where there is one.** A route takes the action `pageActions.create`, not its name.
5. **Let the compiler prove the set.** A name without its definition, a definition without its name, and a misspelled member do not compile.

```ts
const pageCommands = createCommands("pages", ["create"]); // { create: "pages.create" }
const pagePermissions = createPermissions("pages", ["create"]); // { create: "pages:create" }

const pageActions = defineActions({
  actions: {
    create: defineAction({
      class: actionClasses.management,
      input: createInput,
      output: createOutput,
      policy: { permission: pagePermissions.create },
      run: createPage
    })
  },
  commands: pageCommands
});

export const pages = defineModule({
  actions: pageActions,
  name: "pages",
  permissions: { [pagePermissions.create]: [INSTANCE_KIND] },
  router: createRouter((router) => router.post("/", pageActions.create)),
  scopeKinds: [INSTANCE_KIND]
});
```

Write each `defineAction` inside `defineActions`, not in a variable first.

Avoid each of these:

| Instead of                         | Because                            | Write                                  |
| ---------------------------------- | ---------------------------------- | -------------------------------------- |
| `permission: "pages:create"`       | the name is typed again            | `permission: pagePermissions.create`   |
| `pageActions["pages.create"]`      | an action is looked up by a string | `pageActions.create`                   |
| `{ create: "pages." + verb }`      | the prefix is put together by hand | `createCommands("pages", ["create"])`  |
| `{ "pages.create": createPage }`   | nothing checks a plain object      | `defineActions({ actions, commands })` |
| `{ headMismatch: "headMismatch" }` | a client reads the code            | `{ headMismatch: "head_mismatch" }`    |

An error code that a user or an HTTP client sees is snake_case, never camelCase. The member that names it stays camelCase: `applyErrorCodes.headMismatch` is `"head_mismatch"`. `Lowercase<string>` refuses a camelCase code, in the `code` of an `ErrorDefinition` and in the values of a map declared `satisfies Record<string, Lowercase<string>>`.

## Where each name comes from

| Name                      | Source                                                                |
| ------------------------- | --------------------------------------------------------------------- |
| Action                    | `createCommands`, then the member of `defineActions`                  |
| Permission of a module    | `createPermissions`                                                   |
| Permission of the gateway | `accessPermissions`                                                   |
| Scope kind                | `createScopeKinds`, or `INSTANCE_KIND`                                |
| Action class              | `actionClasses`                                                       |
| Database schema           | the constant or the track that owns it, also in tests                 |
| Error code                | `defineErrors` beside the code that returns the error                 |
| HTTP status               | `successStatuses`, `failureStatuses` and `systemStatuses` of `routes` |

For a new kind of name, start with an `as const` object. Write a helper such as `createPermissions` when the names share a prefix and more than one module declares them.

## Where a literal is right

- **The declaration itself:** the prefix and the short names that go into the helper.
- **Migrations.** An applied migration never changes, so it must not follow a constant that does.
- **The expected value of a test**, so that a changed name fails it. See [testing.md](testing.md). What a test passes in comes from the constant.
- **Outside the program:** the prose of documentation, and what a client sends or a database returns, which a schema parses first. A code example in a README or a doc follows the pattern.
