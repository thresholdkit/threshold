import { catalogCommands, type ErrorDefinition, matchRoute, INSTANCE_KIND } from "@thresholdkit/gateway";
import { successStatuses } from "@thresholdkit/routes";
import {
  APPLY_CONTENT_TYPE,
  JSON_CONTENT_TYPE,
  failureBodySchema,
  failureCodeDescription,
  headerNames
} from "@thresholdkit/server";
import { unique } from "@thresholdkit/utilities";
import { match, P } from "ts-pattern";
import { z } from "zod";
import {
  createDocument,
  type ZodObjectInput,
  type ZodOpenApiOperationObject,
  type ZodOpenApiPathsObject,
  type ZodOpenApiResponseObject
} from "zod-openapi";

import type { DocumentedComposition, DocumentedRoute } from "./documented";

import { routeErrors } from "./routeErrors";
import { routeSchemas } from "./routeSchemas";

const OPENAPI_VERSION = "3.1.0";
const SECURITY_SCHEME = "apiKey";
const TARGET_PARAMETER = "ThresholdTarget";
const PARAM_PATTERN = /:(?<name>[A-Za-z][A-Za-z0-9]*)/gu;
const APPLY_SUCCESS =
  "A stream of the apply's messages, one JSON value on each line. The schema is that of one line. Read it to its end: the request succeeded when there is a `done` line for every file and no `error` line. A dry run answers `done` for each file in turn, and a later file can still be refused. A stream that ends without an `error` line and without a `done` for every file leaves the outcome unknown, and so does an `internal_error` line: read the ledger to see whether the migration is there.";

// A header with an `id` is one component, which every response that carries it points to.
const noticeHeader = z
  .string()
  .optional()
  .meta({
    description:
      "Something that a rule of this server tells about an admitted or refused request, as `<code>; severity=<severity>[; at=<time>]` with the code percent-encoded. One header for each notice, and none without one.",
    header: { id: headerNames.notice }
  });
const requestIdHeader = z
  .uuid()
  .meta({ description: "The id that the server gave to the request.", header: { id: headerNames.requestId } });
const authenticateHeader = z
  .literal("Bearer")
  .meta({ description: "How to authenticate.", header: { id: headerNames.wwwAuthenticate } });

const answerHeaders = z.object({ [headerNames.requestId]: requestIdHeader, [headerNames.notice]: noticeHeader });
const challengedHeaders = answerHeaders.extend({ [headerNames.wwwAuthenticate]: authenticateHeader });

const successDescriptions = {
  [successStatuses.accepted]: "The request was accepted.",
  [successStatuses.created]: "Created.",
  [successStatuses.noContent]: "Done, with nothing to answer.",
  [successStatuses.ok]: "The request succeeded."
} as const;

const paramsOf = (path: string) => [...path.matchAll(PARAM_PATTERN)].map((found) => found.groups?.name ?? "");

const operationPath = (path: string) => path.replace(PARAM_PATTERN, "{$<name>}");

// The first segment of a route's path under its set and version: the root API's group, or the name of the module.
const tagOf = ({ path, prefix }: { path: string; prefix: string }) => path.slice(prefix.length + 1).split("/")[0]!;

// A path param is what the action's input says of a field with the same name, or else text. The param of a target says
// which id it is.
const pathParameters = (route: DocumentedRoute) => {
  const target = "target" in route ? route.target : undefined;
  const { input } = route.action;
  const fields: z.core.$ZodShape = input instanceof z.ZodObject ? input.shape : {};
  const toText = (name: string) =>
    target?.param === name
      ? z.string().meta({
          description: `The id of the ${target.kind} that the request is for. It is the target, so a \`${headerNames.target}\` header may only repeat it.`
        })
      : z.string();

  return z.object(Object.fromEntries(paramsOf(route.path).map((name) => [name, fields[name] ?? toText(name)])));
};

// The header that names the target, for a route whose path does not.
const targetHeader = ({ structure }: DocumentedComposition) => {
  const kinds = structure.scopeKinds.filter((kind) => kind !== INSTANCE_KIND);
  const forms = [
    `\`${INSTANCE_KIND}\``,
    ...(kinds.length > 0
      ? [`\`<kind>:<id>\` with one of the kinds ${kinds.map((kind) => `\`${kind}\``).join(", ")}`]
      : [])
  ];
  const { defaultScope } = structure;
  const omitted = match(defaultScope)
    .with(undefined, () => "It is required.")
    .with({ kind: INSTANCE_KIND }, () => `Without it the request is for \`${INSTANCE_KIND}\`.`)
    .otherwise(({ kind }) => `Without it the request is for the default ${kind} of the app.`);
  const value = defaultScope === undefined ? z.string() : z.string().optional();

  return z.object({
    [headerNames.target]: value.meta({
      description: `The scope that the request is for: ${forms.join(", or ")}. ${omitted}`,
      param: { id: TARGET_PARAMETER }
    })
  });
};

// One response for each status, with every code that it can carry. Equal ones are one object, and so one component.
const createErrorResponses = () => {
  const made = new Map<string, ZodOpenApiResponseObject>();

  return (errors: ReadonlyArray<ErrorDefinition>) => {
    const statuses = unique(errors.map(({ status }) => status)).toSorted((a, b) => a - b);

    return Object.fromEntries(
      statuses.map((status) => {
        const answered = errors
          .filter((error) => error.status === status)
          .toSorted((a, b) => (a.code < b.code ? -1 : 1));
        const codes = answered.map(({ code }) => code);
        const id = `${status}.${codes.join(".")}`;
        const response = made.get(id) ?? {
          // The body of every failure, with the codes of this response.
          content: {
            [JSON_CONTENT_TYPE]: {
              schema: failureBodySchema.extend({ code: z.enum(codes).meta({ description: failureCodeDescription }) })
            }
          },
          description: answered.map(({ code, summary }) => `- \`${code}\`: ${summary}`).join("\n"),
          headers: codes.includes("unauthenticated") ? challengedHeaders : answerHeaders,
          id
        };
        made.set(id, response);

        return [status, response];
      })
    );
  };
};

const successResponses = (route: DocumentedRoute) => {
  const answer = ({ schema, type = JSON_CONTENT_TYPE }: { schema: z.core.$ZodType; type?: string }) => ({
    content: { [type]: { schema } }
  });
  const respond = (status: keyof typeof successDescriptions, body: object) => [
    status,
    { description: successDescriptions[status], ...body, headers: answerHeaders }
  ];

  return Object.fromEntries(
    matchRoute({
      action: ({ action, respond: responder, response }) =>
        // What `respond` may answer is in its type only, so each status that it can give is listed.
        responder && response
          ? [
              ...[successStatuses.ok, successStatuses.created, successStatuses.accepted].map((status) =>
                respond(status, answer({ schema: response }))
              ),
              respond(successStatuses.noContent, {})
            ]
          : [respond(successStatuses.ok, answer({ schema: action.output }))],
      operation: ({ action }) =>
        match(action)
          // The output of an apply is one line of the stream that answers it.
          .with({ name: catalogCommands.apply, output: P.select() }, (output) => [
            [
              successStatuses.ok,
              {
                description: APPLY_SUCCESS,
                ...answer({ schema: output, type: APPLY_CONTENT_TYPE }),
                headers: answerHeaders
              }
            ]
          ])
          .with({ name: P.union(catalogCommands.ledger, catalogCommands.read), output: P.select() }, (output) => [
            respond(successStatuses.ok, answer({ schema: output }))
          ])
          .exhaustive(),
      route
    })
  );
};

// The OpenAPI document of one version of a set of an instance's routes, those whose paths start with `prefix`. Nothing
// in it comes from the settings or the database. The library turns every schema into the document, and throws on one
// that it cannot describe.
export const createApiDocument = ({
  composition,
  prefix,
  version
}: {
  composition: DocumentedComposition;
  prefix: string;
  version: string;
}): ReturnType<typeof createDocument> => {
  const errorResponses = createErrorResponses();
  const header = targetHeader(composition);
  const hasAdmission = composition.modules.some(({ admission }) => admission !== undefined);
  const routes: ReadonlyArray<DocumentedRoute> = composition.router
    .getRoutes()
    .filter(({ path }) => path.startsWith(`${prefix}/`));
  const used = new Map<string, number>();
  const paths: ZodOpenApiPathsObject = {};

  for (const route of routes) {
    const id = route.action.name;
    const count = (used.get(id) ?? 0) + 1;
    used.set(id, count);
    const { body, query } = routeSchemas(route);
    const operation: ZodOpenApiOperationObject = {
      // An action that has a second route gets a number for it, since an operation id is used once.
      operationId: count === 1 ? id : `${id}.${count}`,
      requestParams: {
        path: pathParameters(route),
        // The router's types let only a schema that is read as a query stand here.
        ...(query ? { query: query as ZodObjectInput } : {}),
        ...("target" in route && route.target ? {} : { header })
      },
      ...(body
        ? {
            requestBody: {
              content: { [JSON_CONTENT_TYPE]: { schema: body } },
              required: body._zod.optin !== "optional"
            }
          }
        : {}),
      responses: {
        ...successResponses(route),
        ...errorResponses(
          routeErrors({ hasAdmission, hasDefaultScope: composition.structure.defaultScope !== undefined, route })
        )
      },
      summary: route.action.summary,
      tags: [tagOf({ path: route.path, prefix })]
    };
    const path = operationPath(route.path) as `/${string}`;
    paths[path] = { ...paths[path], [route.method.toLowerCase()]: operation };
  }

  return createDocument({
    components: {
      securitySchemes: {
        [SECURITY_SCHEME]: { description: "An API key of the instance.", scheme: "bearer", type: "http" }
      }
    },
    info: { title: "Threshold API", version },
    openapi: OPENAPI_VERSION,
    paths,
    security: [{ [SECURITY_SCHEME]: [] }],
    tags: unique(routes.map(({ path }) => tagOf({ path, prefix })))
      .toSorted()
      .map((name) => ({ name }))
  });
};
