import { type RouteDefinition } from "@thresholdkit/gateway";
import { routeMethods } from "@thresholdkit/routes";

export const takesBody = ({ method }: Pick<RouteDefinition, "method">) =>
  method !== routeMethods.get && method !== routeMethods.delete;

// What a request of the route holds and what a success of it answers, as far as something declares it. Without an
// `input` mapping, the body, or the query of a route without one, goes to the action as it is, so the action's schema
// describes it. An API document reads it here.
export const routeSchemas = (
  route: Pick<RouteDefinition, "action" | "body" | "input" | "method" | "query" | "response">
) => {
  const { action, body, input, query, response } = route;
  const passedOn = input ? undefined : action.input;

  return {
    body: takesBody(route) ? (body ?? passedOn) : undefined,
    query: takesBody(route) ? query : (query ?? passedOn),
    response: response ?? action.output
  };
};
