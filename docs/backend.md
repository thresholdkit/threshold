# Server-side code

## HTTP and API

- Keep request handling thin; use services.
- Use canonical REST URLs.
- Describe a field with `.meta({ description, examples })` from plain zod. The API document is made from the routes with `z.toJSONSchema`, so take no OpenAPI flavour of zod.
- Prefer `z.strictObject`, and mark fields `readOnly` or `writeOnly` through `.meta`.
- Reuse existing shared constants and schemas before writing new ones.
- Change the database only through migrations: see [database.md](database.md).
- Actions, permissions and other names are declared once and never typed again as strings: see [names-in-code.md](names-in-code.md).

## Stores, ports and composition

A stateless, illustrative pattern. The names are generic: they are not existing code and not required names.

```text
HTTP adapter -> composed feature API -> business service -> service-owned port
                                                               ^
composition root -> infrastructure adapter -------------------+
```

- **Business service** owns the behaviour and its input, output and failure contracts.
- **Port** is a narrow contract for a dependency the service needs, such as persistence or a remote system. It belongs to the capability that consumes it. A persistence port is often called a store.
- **Adapter** implements the port with a technology. It owns I/O, persistence mapping and error interpretation.
- **Composition root** creates adapters, injects ports into services and exposes a caller-facing API.
- **HTTP adapter** validates and adapts transport input, calls the composed API and maps outcomes to responses. It owns no business workflow, queries or dependency injection.

Services depend on port contracts, not adapters. This is dependency inversion, not a generic repository layer over every store.

### Scoped APIs

Where it improves correctness, bind identity in stages:

```ts
const scopedAccount = feature.forAccount(accountId);
const resource = scopedAccount.resource(resourceKey);
const version = resource.version(versionNumber);

await version.performAction(command);
```

Each stage binds identity once, so later operations cannot omit or replace it. Keep collection operations apart from operations on one resource. Do not force a fluent API where it clarifies nothing.

### Steps

1. Name the capability and its owner before choosing folders.
2. Define the service contracts and one focused port per real I/O dependency.
3. Keep business decisions in the service; translate infrastructure outcomes to domain outcomes at its boundary.
4. Implement the port in an adapter near its capability. Query, transaction and protocol mechanics stay there.
5. Wire adapters and services at the composition boundary.
6. Test the service with fake ports. When composition binds scope, call through the public stages and assert that identity reaches each operation and results come back. Queries are proven against PostgreSQL in integration tests, not in service tests; see [testing](testing.md).

Do not add ports for pure logic, or layers without distinct ownership. Do not put persistence straight into a service to save code.

## Review checklist

Name the services, ports, adapters, composition root and caller API of the change, then check:

- Dependencies point inward, from composition root through service and port to adapter.
- Persistence and external calls sit behind capability-owned ports.
- Services own business rules and domain outcomes; adapters own I/O.
- Callers use the composed API, not adapters or service internals.
- Scope is bound at the right stage, and tests prove it.
- Service tests use fake ports, not a database.
