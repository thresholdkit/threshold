import { catalogCommands } from "@thresholdkit/engine";
import {
  commandOrActionOf,
  type ErrorDefinition,
  isCatalogRoute,
  outletRoutesOf,
  routeSchemas,
  successStatuses,
  INSTANCE_KIND
} from "@thresholdkit/gateway";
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

import type { ServedRoute } from "../http/servedRoute";
import type { Threshold } from "../instance/createThreshold";

import { APPLY_CONTENT_TYPE, JSON_CONTENT_TYPE } from "../http/contentTypes";
import { failureBodySchema, failureCodeDescription } from "../http/failureBody";
import { headerNames } from "../http/headerNames";
import { routeErrors } from "./routeErrors";

const OPENAPI_VERSION = "3.1.0";
const SECURITY_SCHEME = "apiKey";
const TARGET_PARAMETER = "ThresholdTarget";
const PARAM_PATTERN = /:(?<name>[A-Za-z][A-Za-z0-9]*)/gu;
const APPLY_SUCCESS =
  "A stream of the apply's messages, one JSON value on each line. The schema is that of one line. Read it to its end: the request succeeded when there is a `done` line for every file and no `error` line. A dry run answers `done` for each file in turn, and a later file can still be refused. A stream that ends without an `error` line and without a `done` for every file leaves the outcome unknown, and so does an `internalError` line: read the ledger to see whether the migration is there.";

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

// The first segment of a route's path under its set and version: the outlet's group, or the name of the module.
const tagOf = ({ path, prefix }: { path: string; prefix: string }) => path.slice(prefix.length + 1).split("/")[0]!;

// A path param is what the action's input says of a field with the same name, or else text. The param of a target says
// which id it is.
const pathParameters = (route: ServedRoute) => {
  const target = "target" in route ? route.target : undefined;
  const fields = !isCatalogRoute(route) && route.action.input instanceof z.ZodObject ? route.action.input.shape : {};
  const toText = (name: string) =>
    target?.param === name
      ? z.string().meta({
          description: `The id of the ${target.kind} that the request is for. It is the target, so a \`${headerNames.target}\` header may only repeat it.`
        })
      : z.string();

  return z.object(Object.fromEntries(paramsOf(route.path).map((name) => [name, fields[name] ?? toText(name)])));
};

// The header that names the target, for a route whose path does not.
const targetHeader = ({ structure }: Threshold["composition"]) => {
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

  return (errors: readonly ErrorDefinition[]) => {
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

const successResponses = (route: ServedRoute) => {
  const answer = ({ schema, type = JSON_CONTENT_TYPE }: { schema: z.core.$ZodType; type?: string }) => ({
    content: { [type]: { schema } }
  });
  const respond = (status: keyof typeof successDescriptions, body: object) => [
    status,
    { description: successDescriptions[status], ...body, headers: answerHeaders }
  ];

  return Object.fromEntries(
    match(route)
      .with({ line: P.select(P.nonNullable) }, (line) => [
        [
          successStatuses.ok,
          { description: APPLY_SUCCESS, ...answer({ schema: line, type: APPLY_CONTENT_TYPE }), headers: answerHeaders }
        ]
      ])
      .with({ command: P.string, response: P.select(P.nonNullable) }, (response) => [
        respond(successStatuses.ok, answer({ schema: response }))
      ])
      // What `respond` may answer is in its type only, so each status that it can give is listed.
      .with({ respond: P.nonNullable, response: P.select(P.nonNullable) }, (response) => [
        ...[successStatuses.ok, successStatuses.created, successStatuses.accepted].map((status) =>
          respond(status, answer({ schema: response }))
        ),
        respond(successStatuses.noContent, {})
      ])
      .otherwise((own) => [respond(successStatuses.ok, answer({ schema: own.action.output }))])
  );
};

const summaryOf = (route: ServedRoute) => (isCatalogRoute(route) ? route.summary : route.action.summary);

const schemasOf = (route: ServedRoute) =>
  match(route)
    .with({ body: P.select(), command: catalogCommands.apply }, (body) => ({ body, query: undefined }))
    .with({ command: P.string, query: P.select() }, (query) => ({ body: undefined, query }))
    .otherwise((own) => routeSchemas(own));

// The OpenAPI document of one version of a set of an instance's routes, those whose paths start with `prefix`. Nothing
// in it comes from the settings or the database. The library turns every schema into the document, and throws on one
// that it cannot describe.
export const createApiDocument = ({
  composition,
  prefix,
  version
}: {
  composition: Threshold["composition"];
  prefix: string;
  version: string;
}): ReturnType<typeof createDocument> => {
  const errorResponses = createErrorResponses();
  const header = targetHeader(composition);
  const hasAdmission = composition.modules.some(({ admission }) => admission !== undefined);
  const routes: readonly ServedRoute[] = [...outletRoutesOf(composition.access), ...composition.routes].filter(
    ({ path }) => path.startsWith(`${prefix}/`)
  );
  const used = new Map<string, number>();
  const paths: ZodOpenApiPathsObject = {};

  for (const route of routes) {
    const id = commandOrActionOf(route);
    const count = (used.get(id) ?? 0) + 1;
    used.set(id, count);
    const { body, query } = schemasOf(route);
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
      summary: summaryOf(route),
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
