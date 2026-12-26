import type { SetupTarget } from "./setupPrompts";

// Where a setup is about to connect and whose password it takes. It names the setting and holds no password.
export const describeTarget = ({ database, host, login, passwordSetting, port, server }: SetupTarget) => [
  `database ${database} at host ${host}, port ${port}`,
  `login ${login}, with the password of ${passwordSetting}`,
  ...(server ? [`the server uses database ${server.database} at host ${server.host}, port ${server.port}`] : [])
];
