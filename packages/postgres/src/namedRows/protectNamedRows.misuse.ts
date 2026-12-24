// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import type { Kysely } from "kysely";

import { protectNamedRows } from "./protectNamedRows";

const BOARDS_SCHEMA = "boards";

export const readPolicyWithWrites = (db: Kysely<unknown>) =>
  protectNamedRows({
    db,
    policies: [
      {
        column: "id",
        command: "select",
        named: "boards",
        type: "uuid",
        // @ts-expect-error a policy for reading takes no check on written rows
        writesAlsoMatch: [{ column: "workspace_id", named: "workspaces", type: "uuid" }]
      }
    ],
    schema: BOARDS_SCHEMA,
    table: "boards"
  });
