import type { Alphanumeric, MadeOf, Refused, Widened } from "@thresholdkit/utilities";

/** Contains `true` when the type is a union, such as `boolean`: test it with `true extends IsUnion<...>`. */
export type IsUnion<Value, Whole = Value> = Value extends unknown ? ([Whole] extends [Value] ? false : true) : never;

/** Accepts one text that is known when the code compiles: nothing could check a later step against another. */
export type LiteralKey<Key extends string> =
  Widened<Key> extends true
    ? Refused<"The key is not known when the code compiles: write it out">
    : IsUnion<Key> extends false
      ? Key
      : Refused<"The key is one of several: write one">;

/** What the server accepts in the key and in an option of a grant. It checks the length itself. */
export type IsGrantName<Name extends string> = MadeOf<Name, Alphanumeric | "." | "_" | ":" | "-">;
