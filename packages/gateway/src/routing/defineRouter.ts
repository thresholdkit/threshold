import type { UnionOf } from "@thresholdkit/utilities";

import { z } from "zod";

import type { NamedAction } from "../composition/defineAction";
import type { Refused } from "../shared/refused";

export const routeMethods = { delete: "DELETE", get: "GET", patch: "PATCH", post: "POST", put: "PUT" } as const;

export type RouteMethod = UnionOf<typeof routeMethods>;

/** The statuses a route may answer a success with. A `noContent` answer (204) has no body. */
export const successStatuses = { accepted: 202, created: 201, noContent: 204, ok: 200 } as const;

/** The statuses a route may answer a failure with, so that a failure is never answered as a success. */
export const failureStatuses = {
  badRequest: 400,
  conflict: 409,
  forbidden: 403,
  gone: 410,
  notFound: 404,
  paymentRequired: 402,
  tooManyRequests: 429,
  unprocessableContent: 422
} as const;

// The path of a module itself, and of a group's first route.
export const ROOT_PATH = "/";

// The HTTP status of each of an action's own failure codes that a route names.
export type RouteFailures = Readonly<Record<string, UnionOf<typeof failureStatuses>>>;

// The path parameter that holds the id of the scope a request is for, and the kind of that scope.
export type RouteTarget<Param extends string = string> = { kind: string; param: Param };

export type RouteRequest<Params = Readonly<Record<string, string>>, Body = unknown, Query = unknown> = {
  body: Body;
  params: Params;
  query: Query;
};

export type RouteResponse<Body = unknown> =
  | { body: Body; status: Exclude<UnionOf<typeof successStatuses>, typeof successStatuses.noContent> }
  | { body?: never; status: typeof successStatuses.noContent };

// What a route says about HTTP. The gateway only collects it: the server parses `body` and `query` after the gate,
// calls `input` and `respond`, and parses the response body through `response`.
export type RouteDefinition = {
  action: NamedAction;
  body?: z.core.$ZodType;
  failures?: RouteFailures;
  input?: (request: RouteRequest) => unknown;
  method: RouteMethod;
  // Relative to the module's path.
  path: string;
  // The route's own query, and those of the groups around it, as one schema.
  query?: z.core.$ZodType;
  respond?: (output: unknown) => RouteResponse;
  response?: z.core.$ZodType;
  target?: RouteTarget;
};

// A router without its methods: what a module takes. `names` is in the types only and gives the full names of the
// routed actions. It is a function because nothing is inferred from a property of type `never`.
export type CollectedRouter<Routed extends string = string> = {
  // The paths given to `group`, as written.
  readonly groups: readonly string[];
  readonly names?: () => Routed;
  readonly routes: readonly RouteDefinition[];
};

// "/:orgId/pages/:pageId" gives { orgId: string } & { pageId: string }.
type ParamsOf<Path extends string> = Path extends `${string}:${infer Param}/${infer Rest}`
  ? Record<Param, string> & ParamsOf<`/${Rest}`>
  : Path extends `${string}:${infer Param}`
    ? Record<Param, string>
    : unknown;

type Join<Base extends string, Path extends string> = Path extends typeof ROOT_PATH
  ? Base extends ""
    ? typeof ROOT_PATH
    : Base
  : `${Base}${Path}`;

type NoBody = typeof routeMethods.get | typeof routeMethods.delete;

type Parsed<Schema, Otherwise> = [Schema] extends [never]
  ? Otherwise
  : Schema extends z.core.$ZodType
    ? z.output<Schema>
    : Otherwise;

// The query that the groups around a route share, when none has one.
type NoSharedQuery = Record<never, never>;

type HasSharedQuery<Shared> = [keyof Shared] extends [never] ? false : true;

// What `input` gets as `query`: the route's own, beside the shared one.
type QueryOf<Query, Shared> =
  HasSharedQuery<Shared> extends true ? Shared & Parsed<Query, NoSharedQuery> : Parsed<Query, unknown>;

// A group and what is under it declare each query param once. Both schemas are objects, so that they can be joined.
type QueryFits<Query, Shared> = [Query] extends [never]
  ? unknown
  : HasSharedQuery<Shared> extends false
    ? unknown
    : [Extract<keyof Parsed<Query, NoSharedQuery>, keyof Shared>] extends [never]
      ? unknown
      : Refused<`the group has this query param already: ${Extract<keyof Parsed<Query, NoSharedQuery>, keyof Shared> & string}`>;

// Whether a route may leave `input` out. Its action then gets the body, or the query of a route without one. A body
// that is not declared reaches the action as it came. A method with a body would drop a query, and a shared query must
// be the action's input, no param more.
type FitsWithoutInput<
  Method extends RouteMethod,
  Action extends NamedAction,
  Body,
  Query,
  Shared
> = Method extends NoBody
  ? HasSharedQuery<Shared> extends false
    ? Parsed<Query, NoSharedQuery> extends z.input<Action["input"]>
      ? true
      : false
    : QueryOf<Query, Shared> extends z.input<Action["input"]>
      ? [Exclude<keyof QueryOf<Query, Shared>, keyof z.input<Action["input"]>>] extends [never]
        ? true
        : false
      : false
  : [HasSharedQuery<Shared>, [Query] extends [never] ? false : true] extends [false, false]
    ? Parsed<Body, z.input<Action["input"]>> extends z.input<Action["input"]>
      ? true
      : false
    : false;

type Mapping<Action extends NamedAction, Body, Query, Params, Shared> = (
  request: RouteRequest<Params, Parsed<Body, unknown>, QueryOf<Query, Shared>>
) => z.input<Action["input"]>;

type Response<Action extends NamedAction, Schema extends z.core.$ZodType> =
  | { respond?: never; response?: never }
  | {
      /** Makes the status and body of a success from the action's output: 200, 201, 202, or 204 with no body. */
      respond: (output: z.output<Action["output"]>) => RouteResponse<z.input<Schema>>;
      /** The schema of the response body. It comes together with `respond`. */
      response: Schema;
    };

// The optional form is made with `Partial`, which keeps the comment.
type InputOption<Input> = {
  /**
   * Builds the action's input from `params`, `query` and `body`. It may be left out only when what the action gets
   * without it already fits: the body, or the query of a `get` or a `delete`. A `post`, `put` or `patch` with a query
   * needs it.
   */
  input: Input;
};

type RouteOptions<
  Method extends RouteMethod,
  Action extends NamedAction,
  Body,
  Query,
  Schema extends z.core.$ZodType,
  Path extends string,
  Shared
> = Response<Action, Schema> & {
  /** The schema of the request body. A `get` or a `delete` takes none. Without one the body is passed as it came. */
  body?: Method extends NoBody ? never : Body;
  /** The HTTP status, one of `failureStatuses`, of each of the action's own failure codes that the route names. */
  failures?: RouteFailures;
  /**
   * The schema of the query. The queries of the groups around the route are joined to it, and `input` gets both.
   * An id in a query is not authorized: the action checks it with `context.accessAt`.
   */
  query?: Query & QueryFits<Query, Shared>;
  /**
   * The path param that holds the id of the scope the request is for, and that scope's kind: one of the module's
   * `scopeKinds` except `instance`. It is what the gate authorizes.
   */
  target?: RouteTarget<keyof ParamsOf<Path> & string>;
} & (FitsWithoutInput<Method, Action, Body, Query, Shared> extends true
    ? Partial<InputOption<Mapping<Action, Body, Query, ParamsOf<Path>, Shared>>>
    : InputOption<Mapping<Action, Body, Query, ParamsOf<Path>, Shared>>);

// Without options nothing is declared, so a route may leave them out only when what it passes on already fits.
type OptionsArguments<Method extends RouteMethod, Action extends NamedAction, Shared, Options> =
  FitsWithoutInput<Method, Action, never, never, Shared> extends true ? [options?: Options] : [options: Options];

type AddRoute<Base extends string, Routes extends string, Names extends string, Shared, Method extends RouteMethod> = <
  const Path extends `/${string}`,
  Action extends NamedAction,
  Body extends z.core.$ZodType = never,
  Query extends z.core.$ZodObject = never,
  Schema extends z.core.$ZodType = never
>(
  path: Path & (`${Method} ${Join<Base, Path>}` extends Routes ? Refused<"this route exists already"> : unknown),
  action: Action,
  ...options: OptionsArguments<
    Method,
    NoInfer<Action>,
    Shared,
    RouteOptions<Method, NoInfer<Action>, Body, Query, Schema, Join<Base, Path>, Shared>
  >
) => Router<Base, Routes | `${Method} ${Join<Base, Path>}`, Names | Action["name"], Shared>;

// What `defineRouter` and `group` take: it gets the router to chain on and returns the chain.
type Chain<Base extends string, Routes extends string, Chained extends string, Names extends string, Shared> = (
  router: Router<Base, Routes, never, Shared>
) => Router<Base, Chained, Names, Shared>;

type GroupPath<Path extends string> = Path &
  (Path extends typeof ROOT_PATH ? Refused<'a group cannot be at "/"'> : unknown);

export type Router<
  Base extends string,
  Routes extends string,
  Names extends string,
  // The output of the queries of the groups around the router.
  Shared = NoSharedQuery
> = CollectedRouter<Names> & {
  // In the types only, like `names`: a router of another path is not this one, so a group cannot return it.
  readonly base?: () => Base;
  /** Adds a `DELETE` route that runs `action`. Its path is written as for `get`. */
  delete: AddRoute<Base, Routes, Names, Shared, typeof routeMethods.delete>;
  /**
   * Adds a `GET` route that runs `action`, which only reads. `path` is under the module's path: `/`, or segments of
   * lowercase letters, digits and hyphens, or `:name`.
   */
  get: AddRoute<Base, Routes, Names, Shared, typeof routeMethods.get>;
  group: {
    /** Puts the routes that `build` chains under `path`, which is not `/`. `build` returns the chain. */
    <const Path extends `/${string}`, Inner extends string, InnerNames extends string>(
      path: GroupPath<Path>,
      build: Chain<Join<Base, Path>, Routes, Inner, InnerNames, Shared>
    ): Router<Base, Routes | Inner, Names | InnerNames, Shared>;
    /** Puts the routes that `build` chains under `path`, which is not `/`, with options for all of them. */
    <
      const Path extends `/${string}`,
      Inner extends string,
      InnerNames extends string,
      Query extends z.core.$ZodObject = never
    >(
      path: GroupPath<Path>,
      options: {
        /**
         * What every route under the path takes in its query, beside its own: the two are intersected, so each keeps its
         * checks. Both are object schemas with no param in common. An id in a query is not authorized.
         */
        query?: Query & QueryFits<Query, Shared>;
        /**
         * The target of every route under the path. A route or a nearer group with its own target replaces it as a whole.
         * `param` is one of the full path.
         */
        target?: RouteTarget<keyof ParamsOf<Join<Base, Path>> & string>;
      },
      build: Chain<Join<Base, Path>, Routes, Inner, InnerNames, Shared & Parsed<Query, NoSharedQuery>>
    ): Router<Base, Routes | Inner, Names | InnerNames, Shared>;
  };
  /** Adds a `PATCH` route that runs `action`. Its path is written as for `get`. */
  patch: AddRoute<Base, Routes, Names, Shared, typeof routeMethods.patch>;
  /** Adds a `POST` route that runs `action`. Its path is written as for `get`. */
  post: AddRoute<Base, Routes, Names, Shared, typeof routeMethods.post>;
  /** Adds a `PUT` route that runs `action`. Its path is written as for `get`. */
  put: AddRoute<Base, Routes, Names, Shared, typeof routeMethods.put>;
};

type GroupOptions = { query?: z.core.$ZodObject; target?: RouteTarget };
type Build = (router: unknown) => CollectedRouter;

// A route as a group leaves it: under the group's path, with the group's query and, when it has none, its target. An
// inner group has placed the route first, so the nearest target stays, as a whole.
const placeRoute = ({
  options: { query, target },
  prefix,
  route
}: {
  options: GroupOptions;
  prefix: string;
  route: RouteDefinition;
}): RouteDefinition => {
  const placed: RouteDefinition = { ...route, path: route.path === ROOT_PATH ? prefix : `${prefix}${route.path}` };

  if (target && !placed.target) {
    placed.target = target;
  }

  if (query) {
    placed.query = placed.query === undefined ? query : z.intersection(query, placed.query);
  }

  return placed;
};

const createRouter = ({ groups, routes }: Pick<CollectedRouter, "groups" | "routes">) => {
  const add = (method: RouteMethod) => (path: string, action: NamedAction, options?: object) =>
    createRouter({ groups, routes: [...routes, { ...options, action, method, path }] });

  const group = (prefix: string, optionsOrBuild: GroupOptions | Build, last?: Build) => {
    const [options, build] = typeof optionsOrBuild === "function" ? [{}, optionsOrBuild] : [optionsOrBuild, last!];
    const inner = build(createRouter({ groups: [], routes: [] }));
    const prefixed = inner.routes.map((route) => placeRoute({ options, prefix, route }));

    return createRouter({ groups: [...groups, prefix, ...inner.groups], routes: [...routes, ...prefixed] });
  };

  return {
    delete: add(routeMethods.delete),
    get: add(routeMethods.get),
    group,
    groups,
    patch: add(routeMethods.patch),
    post: add(routeMethods.post),
    put: add(routeMethods.put),
    routes
  };
};

/**
 * Declares a module's HTTP routes, each running one of its actions, mounted at `/<module name>` under the API version. `build` chains them
 * on the router it gets and returns the chain: every call returns a new router, so a result that is dropped adds nothing.
 */
export const defineRouter = <Routes extends string, Names extends string>(
  build: Chain<"", never, Routes, Names, NoSharedQuery>
) => build(createRouter({ groups: [], routes: [] }) as unknown as Router<"", never, never>);
