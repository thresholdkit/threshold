import type { UnionOf, ReadonlyList } from "@thresholdkit/utilities";

import { bootRefusals } from "@thresholdkit/boot";

// The two things that the command does to a database.
export const setupActions = { recover: "recover", setup: "setup" } as const;

export type SetupAction = UnionOf<typeof setupActions>;

export const setupRefusals = {
  bootRefused: "boot_refused",
  databaseUnreachable: "database_unreachable",
  keyFileInTheWay: bootRefusals.keyFileInTheWay,
  keyNotWritten: bootRefusals.keyNotWritten,
  loginNotOwner: bootRefusals.loginNotOwner,
  loginRefused: "login_refused",
  notCreated: "not_created",
  rightMissing: "right_missing",
  seedKeyInactive: bootRefusals.seedKeyInactive,
  seedKeyRequired: bootRefusals.seedKeyRequired,
  serverLoginMissing: "server_login_missing",
  settingsFileInTheWay: "settings_file_in_the_way",
  socketPath: "socket_path",
  storageRefused: "storage_refused",
  twoDatabases: "two_databases"
} as const;

export type SetupProblem =
  | { code: typeof setupRefusals.bootRefused; module: string; refusal: string }
  | { code: typeof setupRefusals.databaseUnreachable; cause: unknown }
  | { code: typeof setupRefusals.keyFileInTheWay; keyFile: string }
  | { code: typeof setupRefusals.keyNotWritten; cause: unknown; keyFile: string }
  | { code: typeof setupRefusals.loginNotOwner }
  | { code: typeof setupRefusals.loginRefused; cause: unknown; login: string }
  | { code: typeof setupRefusals.notCreated; cause: unknown; leftBehind: ReadonlyList<string> }
  | { code: typeof setupRefusals.rightMissing; login: string; right: string }
  | { code: typeof setupRefusals.seedKeyInactive }
  | { code: typeof setupRefusals.seedKeyRequired }
  | { code: typeof setupRefusals.serverLoginMissing; login: string }
  | { code: typeof setupRefusals.settingsFileInTheWay; settingsFile: string }
  | { code: typeof setupRefusals.socketPath }
  | { code: typeof setupRefusals.storageRefused; cause: unknown; refusal: string; tracks: ReadonlyList<string> }
  | { action: SetupAction; code: typeof setupRefusals.twoDatabases; maintenance: string; server: string };
