import type { Kysely } from "kysely";

import { arrayAgg } from "./arrayAgg";

type Tables = { boards: { id: string } };

export const refused = (db: Kysely<Tables>) =>
  db.selectFrom("boards").select((eb) =>
    // @ts-expect-error The table has no such column.
    arrayAgg(eb.ref("title")).as("titles")
  );
