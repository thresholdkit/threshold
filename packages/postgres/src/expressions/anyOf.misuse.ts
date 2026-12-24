import type { Kysely } from "kysely";

import { anyOf } from "./anyOf";

type Tables = { boards: { size: number } };

export const refused = (db: Kysely<Tables>) => {
  const boards = db.selectFrom("boards").select("size");

  // @ts-expect-error The column holds numbers.
  return boards.where("size", "=", anyOf(["1"]));
};
