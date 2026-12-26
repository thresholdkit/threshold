import { ROOT_PATH, routeMethods } from "@thresholdkit/routes";

import type { Module } from "../composition/defineModule";

import { actionClasses } from "../composition/actionClasses";
import { type NamedAction } from "../composition/defineAction";
import { type RouteDefinition } from "../composition/defineRouter";
import { repeated } from "../shared/repeated";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { routesOf } from "./composedRoutes";
import { documentedSchemaProblems, schemaSides } from "./documentedSchema";

// "/", or segments of lowercase letters, digits and hyphens, or ":name".
const routePath = /^(?:\/|(?:\/(?::[A-Za-z][A-Za-z0-9]*|[a-z0-9-]+))+)$/u;

const isParam = (segment: string) => segment.startsWith(":");

const nameOfRoute = ({ method, path }: RouteDefinition) => `${method} ${path}`;

// The id in a request's target comes from the route, so the kind is one of the module's that has ids.
const targetKindProblems = ({ module, route }: { module: Module; route: RouteDefinition }) => {
  const kind = route.target?.kind;

  if (kind === undefined) {
    return [];
  }

  const prefix = `route "${nameOfRoute(route)}" takes its target from kind "${kind}"`;

  if (kind === INSTANCE_KIND) {
    return [`${prefix}, which has no id`];
  }

  return module.scopeKinds.includes(kind) ? [] : [`${prefix}, which module "${module.name}" does not list`];
};

const paramsOf = (path: string) =>
  path.split(ROOT_PATH).flatMap((segment) => (isParam(segment) ? [segment.slice(1)] : []));

const unusedParams = ({ input, path, target }: RouteDefinition) =>
  input ? [] : paramsOf(path).filter((param) => param !== target?.param);

const takesNoBody = ({ method }: RouteDefinition) => method === routeMethods.get || method === routeMethods.delete;

// The schemas of a route that an API document shows. An action's input behind `input` is not one of them.
const documentedSchemas = (route: RouteDefinition) => {
  const { action, body, input, query, response } = route;
  const actionInput = input || takesNoBody(route) ? undefined : { schema: action.input, what: "an action input" };

  return [
    { schema: query, side: schemaSides.request, what: "a query" } as const,
    { side: schemaSides.request, ...(body ? { schema: body, what: "a body" } : actionInput) } as const,
    {
      side: schemaSides.answer,
      ...(response ? { schema: response, what: "a response" } : { schema: action.output, what: "an action output" })
    } as const
  ];
};

const schemaProblems = (route: RouteDefinition) =>
  documentedSchemas(route).flatMap(({ schema, side, what }) =>
    schema
      ? documentedSchemaProblems({ schema, side }).map(
          (problem) => `route "${nameOfRoute(route)}" has ${what} ${problem}`
        )
      : []
  );

const routeProblems = (route: RouteDefinition): readonly string[] => {
  const { action, body, input, method, path, query, respond, response, target } = route;
  const name = nameOfRoute(route);
  return [
    ...(routePath.test(path) ? [] : [`route "${name}" has a path outside the path grammar`]),
    ...(method === routeMethods.get && action.class !== actionClasses.read
      ? [`route "${name}" runs action "${action.name}", which does more than read`]
      : []),
    ...(takesNoBody(route) && body ? [`route "${name}" declares a body, which its method does not take`] : []),
    // A route without a body passes its query on, and whether that fits the action only the types can tell.
    ...(!takesNoBody(route) && query && !input
      ? [`route "${name}" has a query and no "input", so the query would be ignored`]
      : []),
    ...(Boolean(respond) === Boolean(response) ? [] : [`route "${name}" needs both "respond" and "response"`]),
    ...(target && !path.split(ROOT_PATH).includes(`:${target.param}`)
      ? [`route "${name}" takes its target from param "${target.param}", which its path does not have`]
      : []),
    ...repeated(paramsOf(path)).map((param) => `route "${name}" names param "${param}" twice`),
    ...unusedParams(route).map((param) => `route "${name}" does not use param "${param}"`),
    ...schemaProblems(route)
  ];
};

// Every param of a path with the segments before it, params written alike, since a request cannot tell them apart.
const paramPlaces = (path: string) => {
  const segments = path.split(ROOT_PATH);

  return segments.flatMap((segment, index) =>
    isParam(segment)
      ? [
          {
            place: segments
              .slice(0, index)
              .map((before) => (isParam(before) ? ":" : before))
              .join(ROOT_PATH),
            segment
          }
        ]
      : []
  );
};

export const paramNameProblems = (modules: readonly Module[]) => {
  const namesByPlace = new Map<string, Set<string>>();

  for (const { place, segment } of modules.flatMap(routesOf).flatMap(({ path }) => paramPlaces(path))) {
    namesByPlace.set(place, (namesByPlace.get(place) ?? new Set()).add(segment));
  }

  return [...namesByPlace].flatMap(([place, names]) =>
    names.size > 1 ? [`the params "${[...names].join('" and "')}" are at one place, after "${place}"`] : []
  );
};

// Every action has a route, and every route runs an action of its own module.
export const routingProblems = (module: Module) => {
  const actions = Object.values(module.actions ?? {});
  const declared: ReadonlySet<NamedAction> = new Set(actions);
  const routes = routesOf(module);
  const routed: ReadonlySet<NamedAction> = new Set(routes.map(({ action }) => action));

  return [
    ...actions.flatMap((action) =>
      routed.has(action) ? [] : [`action "${action.name}" of module "${module.name}" has no route`]
    ),
    ...routes.flatMap((route) =>
      declared.has(route.action)
        ? []
        : [
            `route "${nameOfRoute(route)}" runs action "${route.action.name}", which module "${module.name}" does not declare`
          ]
    ),
    ...(module.router?.groups.includes(ROOT_PATH) ? [`module "${module.name}" groups routes at "/"`] : []),
    ...routes.flatMap((route) => [...routeProblems(route), ...targetKindProblems({ module, route })])
  ];
};

// "<method> <path>" of every route of the modules, for the check that none is declared twice.
export const routeNamesOf = (modules: readonly Module[]) => modules.flatMap(routesOf).map(nameOfRoute);
