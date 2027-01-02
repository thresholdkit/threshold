import type { z } from "zod";

import { type RouteDefinition } from "@thresholdkit/gateway";
import { routeMethods } from "@thresholdkit/routes";
import { ok, type ReadonlyList } from "@thresholdkit/utilities";

import { checked, toQuery } from "./checked";
import { readBody } from "./readBody";

const BYTES_PER_KIB = 1024;
const BODY_LIMIT_KIB = 64;
// Far above the largest body of the gateway, a role with its permissions, and small enough that many at once cost little.
const BODY_LIMIT = BODY_LIMIT_KIB * BYTES_PER_KIB;

// A route need not declare a schema, and then the value is passed as it came.
const checkedIfDeclared = async ({ schema, value }: { schema?: z.core.$ZodType; value: unknown }) =>
  schema ? checked({ schema, value }) : ok({ value });

// What the route's action gets from a request, checked with the schemas of the route and of the action.
export const readInput = async ({
  params,
  queries,
  request,
  route
}: {
  params: Readonly<Record<string, string>>;
  queries: Readonly<Record<string, ReadonlyList<string> | undefined>>;
  request: Request;
  route: RouteDefinition;
}) => {
  const takesBody = route.method !== routeMethods.get && route.method !== routeMethods.delete;
  const read = takesBody ? await readBody({ limit: BODY_LIMIT, request }) : ok({ body: undefined });

  if (!read.ok) {
    return read;
  }

  const body = await checkedIfDeclared({ schema: route.body, value: read.body });

  if (!body.ok) {
    return body;
  }

  const query = await checkedIfDeclared({ schema: route.query, value: toQuery(queries) });

  if (!query.ok) {
    return query;
  }

  const passedOn = takesBody ? body.value : query.value;
  const input = route.input ? route.input({ body: body.value, params, query: query.value }) : passedOn;
  // The action parses its input again. It is checked here because only here the refused fields are known.
  const accepted = await checked({ schema: route.action.input, value: input });

  return accepted.ok ? ok({ input }) : accepted;
};
