import type { Transaction } from "kysely";

// Until the transaction ends, Postgres refuses any query on a table whose policies apply to the login, instead of
// filtering its rows. For work that has to see every row: only the login that owns the tables gets through.
export const turnRowSecurityOff = async ({ tx }: { tx: Transaction<unknown> }) => {
  await tx
    .selectNoFrom((eb) =>
      eb.fn<string>("set_config", [eb.val("row_security"), eb.val("off"), eb.val(true)]).as("rowSecurity")
    )
    .execute();
};
