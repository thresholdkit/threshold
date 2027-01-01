import { bootRefusals } from "@thresholdkit/boot";

export const setupRefusals = {
  bootRefused: "boot_refused",
  databaseUnreachable: "database_unreachable",
  keyFileInTheWay: "key_file_in_the_way",
  keyNotWritten: bootRefusals.keyNotWritten,
  loginRefused: "login_refused",
  notCreated: "not_created",
  rightMissing: "right_missing",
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
  | { code: typeof setupRefusals.loginRefused; cause: unknown; login: string }
  | { code: typeof setupRefusals.notCreated; cause: unknown; leftBehind: readonly string[] }
  | { code: typeof setupRefusals.rightMissing; login: string; right: string }
  | { code: typeof setupRefusals.serverLoginMissing; login: string }
  | { code: typeof setupRefusals.settingsFileInTheWay; settingsFile: string }
  | { code: typeof setupRefusals.socketPath }
  | { code: typeof setupRefusals.storageRefused; cause: unknown; refusal: string; tracks: readonly string[] }
  | { code: typeof setupRefusals.twoDatabases; maintenance: string; server: string };
