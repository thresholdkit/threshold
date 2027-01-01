import type { MaintenanceDb } from "@thresholdkit/postgres";

// 16 split "may SET ROLE" off membership.
const SET_ROLE_VERSION = 160_000;

// The privilege that `pg_has_role` of the database of `db` takes for "may SET ROLE".
export const readSetRolePrivilege = async (db: MaintenanceDb) => {
  const { version } = await db
    .selectNoFrom((eb) => eb.fn<string>("current_setting", [eb.val("server_version_num")]).as("version"))
    .executeTakeFirstOrThrow();

  return Number(version) >= SET_ROLE_VERSION ? "set" : "member";
};
