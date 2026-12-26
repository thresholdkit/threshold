import type { ActionClass, actionClasses } from "../composition/defineAction";
import type { Alphanumeric, LowerAlphanumeric, MadeOf, Named, Widened } from "../shared/literals";
import type { Refused } from "../shared/refused";

type SegmentFits<Segment extends string> = Segment extends `:${infer Name}`
  ? Named<Name, Alphanumeric>
  : Segment extends ""
    ? false
    : MadeOf<Segment, LowerAlphanumeric | "-">;

type SegmentsFit<Segments extends string> = Segments extends `${infer Head}/${infer Tail}`
  ? SegmentFits<Head> extends true
    ? SegmentsFit<Tail>
    : false
  : SegmentFits<Segments>;

// "/", or segments of lowercase letters, digits and hyphens, or ":name".
type InGrammar<Path extends string> = Path extends "/"
  ? true
  : Path extends `/${infer Segments}`
    ? SegmentsFit<Segments>
    : false;

export type GrammarRefusal<Path extends string> =
  Widened<Path> extends true
    ? unknown
    : InGrammar<Path> extends true
      ? unknown
      : Refused<'a path is "/", or segments of lowercase letters, digits and "-", or ":name"'>;

// "/:orgId/pages/:pageId" gives { orgId: string } & { pageId: string }.
export type ParamsOf<Path extends string> = Path extends `${string}:${infer Param}/${infer Rest}`
  ? Record<Param, string> & ParamsOf<`/${Rest}`>
  : Path extends `${string}:${infer Param}`
    ? Record<Param, string>
    : unknown;

export type ParamOf<Path extends string> = keyof ParamsOf<Path> & string;

type RepeatedParam<Path extends string, Seen extends string = never> = Path extends `${string}:${infer After}`
  ? After extends `${infer Name}/${infer Rest}`
    ? Name extends Seen
      ? Name
      : RepeatedParam<`/${Rest}`, Seen | Name>
    : Extract<After, Seen>
  : never;

// "<segments before it, params written alike>|<name>" for each param, since a request cannot tell two names at one place
// apart.
type ParamPlaces<Segments extends string, Before extends string = ""> = Segments extends `${infer Head}/${infer Tail}`
  ? Head extends `:${infer Name}`
    ? `${Before}|${Name}` | ParamPlaces<Tail, `${Before}/:`>
    : ParamPlaces<Tail, `${Before}/${Head}`>
  : Segments extends `:${infer Name}`
    ? `${Before}|${Name}`
    : never;

// `Routes` are "<method> <full path>" each.
type PlacesOfRoutes<Routes extends string> = Routes extends `${string} /${infer Segments}`
  ? ParamPlaces<Segments>
  : never;

// The other names that the routes have at the places of the params of a path.
type OtherNames<Places extends string, Declared extends string> = Places extends `${infer Place}|${infer Name}`
  ? Extract<Declared, `${Place}|${string}`> extends infer Found
    ? Found extends `${string}|${infer Other}`
      ? Exclude<Other, Name>
      : never
    : never
  : never;

type ClashingName<Path extends string, Routes extends string> = Path extends `/${infer Segments}`
  ? [ParamPlaces<Segments>] extends [never]
    ? never
    : OtherNames<ParamPlaces<Segments>, PlacesOfRoutes<Routes>>
  : never;

// What is wrong with a route, one refusal at a time. `Full` is its path under the groups around it.
export type RouteRefusal<
  Method extends string,
  Path extends string,
  Full extends string,
  Routes extends string,
  Class extends ActionClass
> = `${Method} ${Full}` extends Routes
  ? Refused<"this route exists already">
  : Widened<Full> extends true
    ? unknown
    : unknown extends GrammarRefusal<Path>
      ? [RepeatedParam<Full>] extends [never]
        ? [ClashingName<Full, Routes>] extends [never]
          ? Method extends "GET"
            ? [Class] extends [Exclude<ActionClass, typeof actionClasses.read>]
              ? Refused<'a GET runs only an action of class "read"'>
              : unknown
            : unknown
          : Refused<`another route names the param at this place ":${ClashingName<Full, Routes>}"`>
        : Refused<`this path names the param "${RepeatedParam<Full>}" twice`>
      : GrammarRefusal<Path>;
