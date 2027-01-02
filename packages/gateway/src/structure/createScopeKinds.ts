import type { Refused } from "@thresholdkit/utilities";

import { INSTANCE_KIND, type InstanceKind } from "./defineStructure";

export type ScopeKinds<Names extends ReadonlyArray<string>> = Readonly<{
  // The instance first, then the names in the order written.
  all: () => readonly [InstanceKind, ...Names];
  instance: InstanceKind;
}> & {
  readonly [Name in Names[number]]: Name;
};

// The kinds of a set, the instance included: `ScopeKindOf<typeof scopeKinds>`.
export type ScopeKindOf<Kinds extends { all: () => ReadonlyArray<string> }> = ReturnType<Kinds["all"]>[number];

type Repeated<Names, Seen = never> = Names extends readonly [infer Head, ...infer Rest]
  ? Head extends Seen
    ? Head
    : Repeated<Rest, Seen | Head>
  : never;

// Whether every name is written out. A list of any length, a `string` and a pattern such as `a-${string}` are not.
type IsLiteralList<Names extends ReadonlyArray<string>> = number extends Names["length"]
  ? false
  : Names extends readonly [infer Head extends string, ...infer Rest extends ReadonlyArray<string>]
    ? Record<never, never> extends Record<Head, unknown>
      ? false
      : IsLiteralList<Rest>
    : true;

// "instance" and "all" are members of every set already.
type NamesFit<Names extends ReadonlyArray<string>> =
  IsLiteralList<Names> extends false
    ? Refused<"write the scope kinds as a literal list">
    : [Extract<Names[number], InstanceKind | "all">] extends [never]
      ? [Repeated<Names>] extends [never]
        ? unknown
        : Refused<"a scope kind is named twice">
      : Refused<'"instance" is always there, and "all" is taken'>;

// Names a structure's scope kinds, as createPermissions names permissions. Write them from the outermost kind to the
// innermost: `all()` keeps that order, `defineStructure` needs it, and writes lock the owners of scopes in it.
export const createScopeKinds = <const Names extends ReadonlyArray<string>>(names: Names & NamesFit<Names>) => {
  // A copy, so that a later change to the caller's array changes nothing here.
  const listed: ReadonlyArray<string> = [...names];

  return {
    ...Object.fromEntries(listed.map((name) => [name, name])),
    all: () => [INSTANCE_KIND, ...listed] as const,
    instance: INSTANCE_KIND
  } as unknown as ScopeKinds<Names>;
};
