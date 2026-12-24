import type { ExpressionBuilder, InferResult, Kysely } from "kysely";

import { type Nullable } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";

import { arrayAgg } from "./arrayAgg";

type Tables = { boards: { id: string; name: Nullable<string>; number: number } };

export const accepted = (db: Kysely<Tables>) => {
  const query = db
    .selectFrom("boards")
    .select((eb: ExpressionBuilder<Tables, "boards">) => [
      arrayAgg(eb.ref("id")).as("ids"),
      arrayAgg(eb.ref("boards.name")).as("names"),
      arrayAgg(eb.ref("number")).as("numbers")
    ]);

  expectTypeOf<InferResult<typeof query>>().toEqualTypeOf<
    { ids: string[]; names: Nullable<string>[]; numbers: number[] }[]
  >();

  return query;
};
