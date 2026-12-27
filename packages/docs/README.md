# @thresholdkit/docs

The API documentation of a Threshold instance. This package is responsible for:

- describing the API of a composition as OpenAPI documents, and serving them.

It leaves the rest to others:

- [`server`](https://github.com/thresholdkit/threshold/tree/main/packages/server#readme): the HTTP app, and the start that adds the documentation to it.
- [`gateway`](https://github.com/thresholdkit/threshold/tree/main/packages/gateway#readme): what your app is made of.

**Status:** pre-1.0 and not published to npm. APIs can change before 1.0.

## Add the documentation

Give [`startServer`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#listen-and-stop) of `server` your composition with its documentation, beside the checked variables:

```ts
import { withDocs } from "@thresholdkit/docs";
import { startServer } from "@thresholdkit/server";

await startServer({ composition: withDocs(composition), env });
```

The server adds it unless `API_DOCS` is `false`. Then nothing is built.

## The documents

There is an OpenAPI 3.1 document for each version of each set of routes, served without a key and holding nothing of the settings or the database. The two sets are versioned apart:

| Route                            | Describes                                                                                                   |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET /threshold/v1/openapi.json` | The [root API](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#the-root-api) |
| `GET /v1/openapi.json`           | The routes of the modules, only when a module has a route                                                   |

It is built from what the app already declares, so nothing is written for it:

| In the document             | Comes from                                                                                                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Operations                  | The routes of its set, the [catalog](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#catalog) among those of the root API. No status paths     |
| `operationId` and `summary` | The action's name and summary. A second route of an action has `.2` after its name                                                                                           |
| Tags                        | The name of the module, or of the root API's group, such as `keys`                                                                                                           |
| Parameters and request body | The schemas of the route, or of its action, as a request is written                                                                                                          |
| Successful answers          | The route's `response`, or the action's `output`. A route with `respond` lists 200, 201, 202 and 204                                                                         |
| Errors                      | Every [declared error](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#answer) that the route can answer, by status, with its code and summary |
| Descriptions and examples   | `.meta` on the schemas                                                                                                                                                       |

A route does not declare which status its `respond` returns, so the document lists all four that it could.

The document is made with [`zod-openapi`](https://github.com/samchungy/zod-openapi), which turns every schema into it. The start fails, before the server listens, on a schema that the library cannot describe, such as a custom type or a transform in an answer, with a message that holds the path and method of the route. Two different schemas with the same `.meta` `id` stop it too, also when one of them is this library's, and then the message names the `id`. Some schemas it writes without complaint: a date as a string, which is how JSON carries one, a `bigint` as an integer, which `JSON.stringify` cannot write, and `undefined` as a value that nothing fits. So take a date in a request as `z.iso.datetime()`, and a large integer as a string. An example is not checked against its schema.

## Tests

```sh
vp test --project docs
```

## License

[AGPL-3.0-only](./LICENSE)
