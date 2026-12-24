import type { InferResult, Kysely } from "kysely";

import { type Nullable } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";

import { jsonObjectAgg } from "./jsonObjectAgg";

type Tables = { boards: { name: string; owner: Nullable<string> } };

export const accepted = (db: Kysely<Tables>) => {
  const query = db
    .selectFrom("boards")
    .select((eb) => jsonObjectAgg({ key: eb.ref("name"), value: eb.ref("owner") }).as("owners"));

  expectTypeOf<InferResult<typeof query>>().toEqualTypeOf<{ owners: Record<string, Nullable<string>> }[]>();

  return query;
};
