import type { Kysely } from "kysely";

import { anyOf } from "./anyOf";

type Tables = { boards: { id: string; size: number } };

export const accepted = (db: Kysely<Tables>) => [
  db
    .selectFrom("boards")
    .select("id")
    .where("id", "=", anyOf(["a"])),
  db
    .selectFrom("boards")
    .select("id")
    .where("size", "=", anyOf([1]))
];
