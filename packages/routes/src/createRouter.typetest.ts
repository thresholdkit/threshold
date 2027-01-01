// The reason that options without `input` are refused with is a type argument that the compiler prints and that no
// member has, so it is checked here, beside the type that chooses it.
import { expectTypeOf } from "vite-plus/test";
import { z } from "zod";

import type { InputReason } from "./createRouter";

const query = z.object({ page: z.coerce.number() });

type NoQuery = Record<never, never>;

expectTypeOf<
  InputReason<"GET", never, NoQuery, never, false>
>().toEqualTypeOf<"add `input`: what the action gets without it does not fit">();
expectTypeOf<
  InputReason<"POST", never, NoQuery, never, false>
>().toEqualTypeOf<"add `input`: the body does not fit the action's input">();
expectTypeOf<
  InputReason<"POST", typeof query, NoQuery, never, false>
>().toEqualTypeOf<"add `input`: this method does not pass a query to the action">();
// The query of a group counts like the route's own.
expectTypeOf<
  InputReason<"POST", never, { draftId: string }, never, false>
>().toEqualTypeOf<"add `input`: this method does not pass a query to the action">();
expectTypeOf<
  InputReason<"POST", never, NoQuery, "boardId", true>
>().toEqualTypeOf<"add `input` or a `target`: nothing takes the path param boardId">();
// A target would take the param, and the route would still need `input`.
expectTypeOf<
  InputReason<"POST", typeof query, NoQuery, "boardId", false>
>().toEqualTypeOf<"add `input`: this method does not pass a query to the action">();
