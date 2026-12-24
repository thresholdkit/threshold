import type { Kysely } from "kysely";

import { jsonObjectAgg } from "./jsonObjectAgg";

type Tables = { boards: { createdAt: Date; name: string; views: bigint } };

export const refused = (db: Kysely<Tables>) =>
  db.selectFrom("boards").select((eb) => [
    // @ts-expect-error JSON holds a date as text.
    jsonObjectAgg({ key: eb.ref("name"), value: eb.ref("createdAt") }).as("created"),
    // @ts-expect-error JSON has no bigint.
    jsonObjectAgg({ key: eb.ref("name"), value: eb.ref("views") }).as("views")
  ]);
