import type { Refused, UnionOf, Widened } from "@thresholdkit/utilities";
import type { z } from "zod";

import type { successStatuses } from "./httpStatuses";
import type { GrammarRefusal, ParamOf, ParamsOf, RouteRefusal, UsedRefusal } from "./pathFits";
import type { RoutedAction } from "./routedAction";

import { type ROOT_PATH, type GroupOptions, placeRoute } from "./placeRoute";

export { ROOT_PATH } from "./placeRoute";

export const routeMethods = { delete: "DELETE", get: "GET", patch: "PATCH", post: "POST", put: "PUT" } as const;

export type RouteMethod = UnionOf<typeof routeMethods>;

// The path parameter that holds the id of the scope a request is for, and the kind of that scope.
export type RouteTarget<Param extends string = string, Kind extends string = string> = { kind: Kind; param: Param };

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
export type RouteDefinition<Bound extends RoutedAction = RoutedAction> = {
  action: Bound;
  body?: z.core.$ZodType;
  input?: (request: RouteRequest) => unknown;
  method: RouteMethod;
  // Relative to the module's path.
  path: string;
  // The route's own query, and those of the groups around it, as one schema.
  query?: z.ZodObject;
  respond?: (output: unknown) => RouteResponse;
  response?: z.core.$ZodType;
  target?: RouteTarget;
};

declare const collected: unique symbol;

// A router without its methods: what a module takes, and `use`. `kinds`, `listed` and `names` are in the types only: the
// kinds of the targets, "<method> <full path>" of each route, and the full names of the routed actions. Each is a function
// because nothing is inferred from a property of type `never`.
export type CollectedRouter<
  Bound extends RoutedAction = RoutedAction,
  Routed extends string = string,
  Targeted extends string = string,
  Listed extends string = string
> = Readonly<{
  // Type-only brand: only a router has it, so an object with a `getRoutes` of its own is not taken for one.
  [collected]: true;
  kinds?: () => Targeted;
  listed?: () => Listed;
  names?: () => Routed;
  getRoutes: () => ReadonlyArray<RouteDefinition<Bound>>;
}>;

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

// What can be read as a query: an object, also one with a transform or a lazy around it.
type TakenAsQuery<Schema> = Schema extends z.ZodObject
  ? true
  : Schema extends z.core.$ZodPipe<infer In, z.core.$ZodType>
    ? TakenAsQuery<In>
    : Schema extends z.core.$ZodLazy<infer Inner>
      ? TakenAsQuery<Inner>
      : false;

// Whether a route may leave `input` out. Its action then gets the body, or the query of a route without one. A body
// that is not declared reaches the action as it came. A method with a body would drop a query, and a shared query must
// be the action's input, no param more. An action's input that stands in for a query has to be taken as one.
type FitsWithoutInput<
  Method extends RouteMethod,
  Action extends RoutedAction,
  Body,
  Query,
  Shared
> = Method extends NoBody
  ? HasSharedQuery<Shared> extends false
    ? Parsed<Query, NoSharedQuery> extends z.input<Action["input"]>
      ? [Query] extends [never]
        ? TakenAsQuery<Action["input"]>
        : true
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

type Mapping<Action extends RoutedAction, Body, Query, Params, Shared> = (
  request: RouteRequest<Params, Parsed<Body, unknown>, QueryOf<Query, Shared>>
) => z.input<Action["input"]>;

// The side without a response is written last: TypeScript then reports a missing `input` as such, not a missing `respond`.
type Response<Action extends RoutedAction, Schema extends z.core.$ZodType> =
  | {
      /** Makes the status and body of a success from the action's output: 200, 201, 202, or 204 with no body. */
      respond: (output: z.output<Action["output"]>) => RouteResponse<z.input<Schema>>;
      /** The schema of the response body. It comes together with `respond`. */
      response: Schema;
    }
  | { respond?: never; response?: never };

// The optional form is made with `Partial`, which keeps the comment. The compiler names this type where `input` is
// missing, so `_Reason` is there to be printed, and stands first so that a long line does not cut it off. No member
// has it, so that options typed for one route still fit another.
type InputOption<_Reason extends string, Input> = {
  /**
   * Builds the action's input from `params`, `query` and `body`. It may be left out only when what the action gets
   * without it already fits: the body, or the query of a `get` or a `delete`. A `post`, `put` or `patch` with a query
   * needs it, and so does a route with a path param that no target takes.
   */
  input: Input;
};

// The params of a path that no target takes: the route's own, or else that of the groups around it.
type Untaken<Path extends string, Taken extends string, GroupParam extends string> =
  Widened<Path> extends true ? never : Exclude<ParamOf<Path>, [Taken] extends [never] ? GroupParam : Taken>;

type IsOne<Member, All = Member> = [Member] extends [never]
  ? false
  : Member extends All
    ? [All] extends [Member]
      ? true
      : false
    : never;

// A route has one target, which takes one param and stands in for that of the groups around it. So it takes what is
// left only where the full path has a single param.
type TakesUntaken<Params extends string> = IsOne<Params> extends true ? "`input` or a `target`" : "`input`";

// Why options that are there need `input`. Exported for the type test only, which is the one way to check the text.
// A target helps only where what the action gets fits, and the param is all that is missing.
export type InputReason<
  Method extends RouteMethod,
  Query,
  Shared,
  Unused extends string,
  Params extends string,
  Fits extends boolean
> = Fits extends false
  ? Method extends NoBody
    ? "add `input`: what the action gets without it does not fit"
    : [HasSharedQuery<Shared>, [Query] extends [never] ? false : true] extends [false, false]
      ? "add `input`: the body does not fit the action's input"
      : "add `input`: this method does not pass a query to the action"
  : `add ${TakesUntaken<Params>}: nothing takes the path param ${Unused}`;

type RouteOptions<
  Method extends RouteMethod,
  Action extends RoutedAction,
  Body,
  Query,
  Schema extends z.core.$ZodType,
  Path extends string,
  Shared,
  GroupParam extends string,
  TargetParam extends string,
  TargetKind extends string
> = Response<Action, Schema> & {
  /** The schema of the request body. A `get` or a `delete` takes none. Without one the body is passed as it came. */
  body?: Method extends NoBody ? never : Body;
  /**
   * The schema of the query. The queries of the groups around the route are joined to it, and `input` gets both.
   * An id in a query is not authorized: the action checks it with `context.accessAt`.
   */
  query?: Query & QueryFits<Query, Shared>;
  /**
   * The path param that holds the id of the scope the request is for, and that scope's kind: one of the module's
   * `scopeKinds` except `instance`. It is what the gate authorizes.
   */
  target?: RouteTarget<TargetParam, TargetKind>;
} & ([FitsWithoutInput<Method, Action, Body, Query, Shared>, Untaken<Path, TargetParam, GroupParam>] extends [
    true,
    never
  ]
    ? Partial<InputOption<string, Mapping<Action, Body, Query, ParamsOf<Path>, Shared>>>
    : InputOption<
        InputReason<
          Method,
          Query,
          Shared,
          Untaken<Path, TargetParam, GroupParam>,
          ParamOf<Path>,
          FitsWithoutInput<Method, Action, Body, Query, Shared>
        >,
        Mapping<Action, Body, Query, ParamsOf<Path>, Shared>
      >);

// Whether the action takes every param of the shared query as it is, so that a query of the route can add what is missing.
type SharedCanStay<Action extends RoutedAction, Shared> = [
  Exclude<keyof Shared, keyof z.input<Action["input"]>>
] extends [never]
  ? Shared extends Pick<z.input<Action["input"]>, Extract<keyof Shared, keyof z.input<Action["input"]>>>
    ? true
    : false
  : false;

// A query is an object, so it cannot make the input of an action that takes none.
type TakesObject<Input> = unknown extends Input
  ? true
  : [Exclude<Extract<Input, object>, ReadonlyArray<unknown>>] extends [never]
    ? false
    : true;

// Whether a query alone can settle it: the action takes an object, and no path param is left for `input` to take.
type QueryCanHelp<Action extends RoutedAction, Unused extends string> = [Unused] extends [never]
  ? TakesObject<z.input<Action["input"]>>
  : false;

// Why a route cannot do without options, where a target alone does not help.
type OptionsReason<
  Method extends RouteMethod,
  Action extends RoutedAction,
  Shared,
  Unused extends string
> = Method extends NoBody
  ? HasSharedQuery<Shared> extends true
    ? [SharedCanStay<Action, Shared>, QueryCanHelp<Action, Unused>] extends [true, true]
      ? "add options with `query` or `input`: the query of the group lacks a param of the action's input"
      : "add options with `input`: the query of the group does not fit the action's input"
    : QueryCanHelp<Action, Unused> extends true
      ? "add options with `query` or `input`: the route passes on nothing that fits the action's input"
      : "add options with `input`: the route passes on nothing that fits the action's input"
  : "add options with `input`: a group with a query is around this route";

// Without options nothing is declared, so a route may leave them out only when what it passes on already fits, and the
// groups around it take its params.
type FitsWithoutOptions<Method extends RouteMethod, Action extends RoutedAction, Shared, Unused extends string> = [
  FitsWithoutInput<Method, Action, never, never, Shared>,
  Unused
] extends [true, never]
  ? true
  : false;

type OptionsRefusal<
  Method extends RouteMethod,
  Action extends RoutedAction,
  Shared,
  Unused extends string,
  Params extends string
> =
  FitsWithoutOptions<Method, Action, Shared, Unused> extends true
    ? unknown
    : FitsWithoutInput<Method, Action, never, never, Shared> extends true
      ? Refused<`add options with ${TakesUntaken<Params>}: nothing takes the path param ${Unused}`>
      : Refused<OptionsReason<Method, Action, Shared, Unused>>;

// A route that is refused takes its options as required, also where they could be left out. A call with two arguments
// then reports the first signature alone, not a failure of both.
type OptionsArguments<
  Method extends RouteMethod,
  Action extends RoutedAction,
  Shared,
  Unused extends string,
  Refusal,
  Options
> = [FitsWithoutOptions<Method, Action, Shared, Unused>, unknown extends Refusal ? true : false] extends [true, true]
  ? [options?: Options]
  : [options: Options];

// A route's path is refused for one thing at a time: two refusals at once would leave `never` in the error.
type PathRefusal<Refusal, Otherwise> = unknown extends Refusal ? Otherwise : Refusal;

// A route without options has a signature of its own to say why it needs them: where an argument is missing, the
// compiler only counts. The other one takes its options as a rest tuple, so that they can be spread into it.
type AddRoute<
  Bound extends RoutedAction,
  ReadClass extends string,
  Base extends string,
  Routes extends string,
  Names extends string,
  Shared,
  GroupParam extends string,
  Kinds extends string,
  Method extends RouteMethod
> = {
  <const Path extends `/${string}`, Action extends Bound>(
    path: Path &
      PathRefusal<
        RouteRefusal<Method, Path, Join<Base, Path>, Routes, NoInfer<Action>["class"], ReadClass>,
        OptionsRefusal<
          Method,
          NoInfer<Action>,
          Shared,
          Untaken<Join<Base, Path>, never, GroupParam>,
          ParamOf<Join<Base, Path>>
        >
      >,
    action: Action
  ): Router<
    Bound,
    ReadClass,
    Base,
    Routes | `${Method} ${Join<Base, Path>}`,
    Names | Action["name"],
    Shared,
    GroupParam,
    Kinds
  >;
  <
    const Path extends `/${string}`,
    Action extends Bound,
    Body extends z.core.$ZodType = never,
    Query extends z.ZodObject = never,
    Schema extends z.core.$ZodType = never,
    TargetParam extends ParamOf<Join<Base, Path>> = never,
    const TargetKind extends string = never
  >(
    path: Path & RouteRefusal<Method, Path, Join<Base, Path>, Routes, NoInfer<Action>["class"], ReadClass>,
    action: Action,
    ...options: OptionsArguments<
      Method,
      NoInfer<Action>,
      Shared,
      Untaken<Join<Base, Path>, never, GroupParam>,
      RouteRefusal<Method, Path, Join<Base, Path>, Routes, NoInfer<Action>["class"], ReadClass>,
      RouteOptions<
        Method,
        NoInfer<Action>,
        Body,
        Query,
        Schema,
        Join<Base, Path>,
        Shared,
        GroupParam,
        TargetParam,
        TargetKind
      >
    >
  ): Router<
    Bound,
    ReadClass,
    Base,
    Routes | `${Method} ${Join<Base, Path>}`,
    Names | Action["name"],
    Shared,
    GroupParam,
    // NoInfer keeps the contextual type of a returned chain from deciding the kind.
    Kinds | NoInfer<TargetKind>
  >;
};

// What `createRouter` and `group` take: it gets the router to chain on and returns the chain.
type Chain<
  Bound extends RoutedAction,
  ReadClass extends string,
  Base extends string,
  Routes extends string,
  Chained extends string,
  Names extends string,
  Shared,
  GroupParam extends string,
  Kinds extends string,
  ChainedKinds extends string
> = (
  router: Router<Bound, ReadClass, Base, Routes, never, Shared, GroupParam, Kinds>
) => Router<Bound, ReadClass, Base, Chained, Names, Shared, GroupParam, ChainedKinds>;

type GroupPath<Path extends string> = Path &
  (Path extends typeof ROOT_PATH ? Refused<'a group cannot be at "/"'> : GrammarRefusal<Path>);

// The routes of a used router under the path that uses it. A router whose routes the types no longer list adds none.
type PlacedRoutes<Base extends string, Listed extends string> = string extends Listed
  ? never
  : Listed extends `${infer Method} ${infer Path}`
    ? `${Method} ${Join<Base, Path>}`
    : never;

// A used router was typed without knowing what is around it, so nothing around it may add to what its routes take.
type UseRefusal<Base extends string, Routes extends string, Placed extends string, Shared, GroupParam extends string> =
  HasSharedQuery<Shared> extends true
    ? Refused<"a group with a query cannot use a router, which was typed without that query">
    : [GroupParam] extends [never]
      ? Base extends `${string}:${string}`
        ? Refused<"a path with a param cannot use a router, which was typed without that param">
        : UsedRefusal<Placed, Routes>
      : Refused<"a group with a target cannot use a router, which was typed without that target">;

// The target param of the routes under a group: its own, or else that of the groups around it.
type NearestParam<Own extends string, Around extends string> = [Own] extends [never] ? Around : Own;

export type Router<
  Bound extends RoutedAction,
  ReadClass extends string,
  Base extends string,
  Routes extends string,
  Names extends string,
  // The output of the queries of the groups around the router.
  Shared = NoSharedQuery,
  // The target param of the nearest group around the router that has a target.
  GroupParam extends string = never,
  // The kinds of the targets declared so far.
  Kinds extends string = never
> = Readonly<{
  // In the types only, like `names`: a router of another path is not this one, so a group cannot return it.
  base?: () => Base;
}> &
  CollectedRouter<Bound, Names, Kinds, Routes> & {
    /** Adds a `DELETE` route that runs `action`. Its path is written as for `get`. */
    delete: AddRoute<Bound, ReadClass, Base, Routes, Names, Shared, GroupParam, Kinds, typeof routeMethods.delete>;
    /**
     * Adds a `GET` route that runs `action`, which only reads. `path` is under the module's path: `/`, or segments of
     * lowercase letters, digits and hyphens, or `:name`.
     */
    get: AddRoute<Bound, ReadClass, Base, Routes, Names, Shared, GroupParam, Kinds, typeof routeMethods.get>;
    group: {
      /** Puts the routes that `build` chains under `path`, which is not `/`. `build` returns the chain. */
      <const Path extends `/${string}`, Inner extends string, InnerNames extends string, InnerKinds extends string>(
        path: GroupPath<Path>,
        build: Chain<
          Bound,
          ReadClass,
          Join<Base, Path>,
          Routes,
          Inner,
          InnerNames,
          Shared,
          GroupParam,
          Kinds,
          InnerKinds
        >
      ): Router<Bound, ReadClass, Base, Routes | Inner, Names | InnerNames, Shared, GroupParam, Kinds | InnerKinds>;
      /** Puts the routes that `build` chains under `path`, which is not `/`, with options for all of them. */
      <
        const Path extends `/${string}`,
        Inner extends string,
        InnerNames extends string,
        InnerKinds extends string,
        Query extends z.ZodObject = never,
        TargetParam extends ParamOf<Join<Base, Path>> = never,
        const TargetKind extends string = never
      >(
        path: GroupPath<Path>,
        options: {
          /**
           * What every route under the path takes in its query, beside its own: the two are joined into one object that
           * keeps the checks of both. Both are object schemas with no param in common. A param that neither declares is
           * refused when either is strict. An id in a query is not authorized.
           */
          query?: Query & QueryFits<Query, Shared>;
          /**
           * The target of every route under the path. A route or a nearer group with its own target replaces it as a whole.
           * `param` is one of the full path.
           */
          target?: RouteTarget<TargetParam, TargetKind>;
        },
        build: Chain<
          Bound,
          ReadClass,
          Join<Base, Path>,
          Routes,
          Inner,
          InnerNames,
          Shared & Parsed<Query, NoSharedQuery>,
          NearestParam<TargetParam, GroupParam>,
          Kinds | TargetKind,
          InnerKinds
        >
      ): Router<Bound, ReadClass, Base, Routes | Inner, Names | InnerNames, Shared, GroupParam, Kinds | InnerKinds>;
    };
    /** Adds a `PATCH` route that runs `action`. Its path is written as for `get`. */
    patch: AddRoute<Bound, ReadClass, Base, Routes, Names, Shared, GroupParam, Kinds, typeof routeMethods.patch>;
    /** Adds a `POST` route that runs `action`. Its path is written as for `get`. */
    post: AddRoute<Bound, ReadClass, Base, Routes, Names, Shared, GroupParam, Kinds, typeof routeMethods.post>;
    /** Adds a `PUT` route that runs `action`. Its path is written as for `get`. */
    put: AddRoute<Bound, ReadClass, Base, Routes, Names, Shared, GroupParam, Kinds, typeof routeMethods.put>;
    /**
     * Adds the routes of a finished router here, as they are. Use it in a group to put them under a path, which takes no
     * query, target or param.
     */
    use: <Listed extends string = never, UsedNames extends string = never, UsedKinds extends string = never>(
      router: CollectedRouter<Bound, UsedNames, UsedKinds, Listed> &
        UseRefusal<Base, Routes, PlacedRoutes<Base, NoInfer<Listed>>, Shared, GroupParam>
    ) => Router<
      Bound,
      ReadClass,
      Base,
      Routes | PlacedRoutes<Base, Listed>,
      Names | UsedNames,
      Shared,
      GroupParam,
      Kinds | UsedKinds
    >;
  };

type Build = (router: unknown) => CollectedRouter;

const toRouter = (routes: ReadonlyArray<RouteDefinition>) => {
  const append = (added: ReadonlyArray<RouteDefinition>) => toRouter([...routes, ...added]);
  const add = (method: RouteMethod) => (path: string, action: RoutedAction, options?: object) =>
    append([{ ...options, action, method, path }]);

  const group = (prefix: string, optionsOrBuild: GroupOptions | Build, last?: Build) => {
    const [options, build] = typeof optionsOrBuild === "function" ? [{}, optionsOrBuild] : [optionsOrBuild, last!];
    const inner = build(toRouter([]));

    return append(inner.getRoutes().map((route) => placeRoute({ options, prefix, route })));
  };

  return {
    delete: add(routeMethods.delete),
    get: add(routeMethods.get),
    getRoutes: () => routes,
    group,
    patch: add(routeMethods.patch),
    post: add(routeMethods.post),
    put: add(routeMethods.put),
    use: (router: CollectedRouter) => append(router.getRoutes())
  };
};

/** The router that a `createRouter` gives: under no path and no group. */
export type RootRouter<
  Bound extends RoutedAction,
  ReadClass extends string,
  Routes extends string,
  Names extends string,
  Kinds extends string
> = Router<Bound, ReadClass, "", Routes, Names, NoSharedQuery, never, Kinds>;

/** What a `createRouter` takes: it gets the router to chain on and returns the chain. */
export type RootChain<
  Bound extends RoutedAction,
  ReadClass extends string,
  Routes extends string,
  Names extends string,
  Kinds extends string
> = Chain<Bound, ReadClass, "", never, Routes, Names, NoSharedQuery, never, never, Kinds>;

/** Gives the `createRouter` of one kind of action. `ReadClass` is the class of an action that a `GET` may run. */
export const createRouterFactory =
  <Bound extends RoutedAction, ReadClass extends string>() =>
  <Routes extends string, Names extends string, Kinds extends string>(
    build: RootChain<Bound, ReadClass, Routes, Names, Kinds>
  ) =>
    build(toRouter([]) as unknown as Router<Bound, ReadClass, "", never, never>);
