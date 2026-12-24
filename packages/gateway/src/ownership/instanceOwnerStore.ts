import { anyOf } from "@thresholdkit/postgres";
import { nook, ok } from "@thresholdkit/utilities";

import { gatewayTables } from "../database/gatewayTables";
import { subjectSchema } from "../identity/subject";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { defineOwnerStore, ownershipErrorCodes } from "./defineOwnerStore";

// The table holds one row, so the scope id is not needed.
export const instanceOwnerStore = defineOwnerStore({
  ownedBy: async ({ db, subjects }) => {
    const row = await gatewayTables(db)
      .selectFrom("instance_owner")
      .select("subject")
      .where("subject", "=", anyOf(subjects))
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
  },
  transferAll: async ({ previousOwners, to, tx, within }) => {
    // The instance is inside no scope.
    if (within !== null) {
      return [];
    }

    const moved = await gatewayTables(tx)
      .updateTable("instance_owner")
      .set({ subject: to })
      .where("subject", "=", anyOf(previousOwners))
      .returning("subject")
      .executeTakeFirst();

    return moved === undefined ? [] : [INSTANCE_KIND];
  }
});
