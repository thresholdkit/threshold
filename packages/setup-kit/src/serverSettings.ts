import { settingNames } from "@thresholdkit/settings";

import type { Login, MissingParts } from "./createMissing";

import { toDatabaseUrl } from "./toDatabaseUrl";

export type ServerAddress = { encrypted: boolean; host: string; port: number };

// The settings of the server. The one of the maintenance is left out when both logins are one.
export const toServerSettings = ({
  address,
  parts: { database, owner, server }
}: {
  address: ServerAddress;
  parts: Pick<MissingParts, "database" | "owner" | "server">;
}) => {
  const urlOf = ({ name, password }: Login) =>
    toDatabaseUrl({ ...address, database: database.name, password, user: name });

  return {
    [settingNames.databaseUrl]: urlOf(server),
    ...(owner.name !== server.name && { [settingNames.databaseMaintenanceUrl]: urlOf(owner) })
  };
};
