import { nook, ok } from "@thresholdkit/utilities";

import { INSTANCE_KIND } from "../structure/structure";
import { gatewayTables } from "./gatewayTables";
import { defineOwnerStore, ownershipErrorCodes } from "./ownerStore";
import { subjectSchema } from "./subject";

// The table holds one row, so the scope id is not needed.
export const instanceOwnerStore = defineOwnerStore({
  ownedBy: async ({ db, subject }) => {
    const row = await gatewayTables(db)
      .selectFrom("instance_owner")
      .select("subject")
      .where("subject", "=", subject)
      .executeTakeFirst();

    return row === undefined ? [] : [INSTANCE_KIND];
  },
  ownerOf: async ({ db }) => {
    const row = await gatewayTables(db).selectFrom("instance_owner").select("subject").executeTakeFirst();

    return row === undefined ? null : subjectSchema.parse(row.subject);
  },
  transfer: async ({ from, to, tx }) => {
    const { numUpdatedRows } = await gatewayTables(tx)
      .updateTable("instance_owner")
      .set({ subject: to })
      .where("subject", "=", from)
      .executeTakeFirstOrThrow();

    return numUpdatedRows === 0n ? nook({ code: ownershipErrorCodes.ownerChanged }) : ok();
  }
});
