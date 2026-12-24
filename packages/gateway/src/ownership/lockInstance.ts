import type { Transaction } from "kysely";

import { gatewayRows } from "../database/gatewayRows";
import { gatewayTables } from "../database/gatewayTables";

// Holds the instance owner's row until the transaction ends. Writes that give access at the instance take this lock
// before any key's, so they run one at a time with each other and with a change of the instance owner.
export const lockInstance = async ({ tx }: { tx: Transaction<unknown> }) => {
  await gatewayRows.withNamed({
    db: tx,
    named: { owner_instance: true },
    run: (named) => gatewayTables(named).selectFrom("instance_owner").select("subject").forNoKeyUpdate().execute()
  });
};
