import { anyOf } from "@thresholdkit/postgres";
import { nook, ok } from "@thresholdkit/utilities";

import { gatewayRows } from "../database/gatewayRows";
import { gatewayTables } from "../database/gatewayTables";
import { subjectSchema } from "../identity/subject";
import { INSTANCE_KIND } from "../structure/defineStructure";
import { defineOwnerStore, ownershipErrorCodes } from "./defineOwnerStore";

// The table holds one row, so the scope id is not needed.
export const instanceOwnerStore = defineOwnerStore({
  ownedBy: async ({ db, subjects }) => {
    const rows = await gatewayRows.readNamed({
      db,
      named: { owner_subjects: subjects },
      query: (named) =>
        gatewayTables(named).selectFrom("instance_owner").select("subject").where("subject", "=", anyOf(subjects))
    });

    return rows.length === 0 ? [] : [INSTANCE_KIND];
  },
  ownerOf: async ({ db }) => {
    const [row] = await gatewayRows.readNamed({
      db,
      named: { owner_instance: true },
      query: (named) => gatewayTables(named).selectFrom("instance_owner").select("subject")
    });

    return row === undefined ? null : subjectSchema.parse(row.subject);
  },
  transfer: async ({ from, to, tx }) => {
    const { numUpdatedRows } = await gatewayRows.withNamed({
      db: tx,
      named: { owner_instance: true },
      run: (named) =>
        gatewayTables(named)
          .updateTable("instance_owner")
          .set({ subject: to })
          .where("subject", "=", from)
          .executeTakeFirstOrThrow()
    });

    return numUpdatedRows === 0n ? nook({ code: ownershipErrorCodes.ownerChanged }) : ok();
  },
  transferAll: async ({ previousOwners, to, tx, within }) => {
    // The instance is inside no scope.
    if (within !== null) {
      return [];
    }

    const moved = await gatewayRows.withNamed({
      db: tx,
      named: { owner_instance: true },
      run: (named) =>
        gatewayTables(named)
          .updateTable("instance_owner")
          .set({ subject: to })
          .where("subject", "=", anyOf(previousOwners))
          .returning("subject")
          .executeTakeFirst()
    });

    return moved === undefined ? [] : [INSTANCE_KIND];
  }
});
