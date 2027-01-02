import type { UnionOf, ReadonlyList } from "@thresholdkit/utilities";

export const loginKinds = { owner: "owner", server: "server" } as const;

type LoginKind = UnionOf<typeof loginKinds>;

export type Administrator = { host: string; password: string; port: number; user: string };

// Where a setup on settings is about to connect.
export type SetupTarget = {
  database: string;
  host: string;
  // The login that migrates and creates the first owner.
  login: string;
  // The setting that gave its password, and where it came from.
  passwordSetting: string;
  port: number;
  // Where the server connects, when that is another address.
  server: { database: string; host: string; port: number } | undefined;
};

// What a setup on settings is about to change.
export type AddressTarget = SetupTarget & {
  // The login that is given the rights of a server, when it is another one.
  serverLogin: string | undefined;
  // The settings that could go unnoticed: of the environment, or of `.env` beside arguments.
  settings: ReadonlyList<string>;
};

// What the recovery asks a person. It acts only after a yes.
export type RecoverPrompts = {
  // Asked after it said what it will do. `settings` are those that could go unnoticed. No unless said.
  confirmRecovery: (a: { settings: ReadonlyList<string> }) => Promise<boolean>;
};

// What the setup asks a person. It acts only after `confirm` or `confirmAddress`.
export type SetupPrompts = {
  administrator: () => Promise<Administrator>;
  // Told what is about to change.
  confirm: (steps: readonly string[]) => Promise<boolean>;
  // For values that the environment or `.env` gives, which may belong to another project. No unless said.
  confirmAddress: (target: AddressTarget) => Promise<boolean>;
  databaseName: () => Promise<string>;
  // Whether to encrypt the connections to a host that is not this machine.
  encrypt: (host: string) => Promise<boolean>;
  loginName: (kind: LoginKind) => Promise<string>;
  // For a login that does not exist yet, an empty answer means that a password is generated.
  loginPassword: (a: { exists: boolean; login: string }) => Promise<string>;
};
