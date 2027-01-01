import { confirm, input, number, password } from "@inquirer/prompts";

import { describeTarget } from "./describeTarget";
import { loginKinds, type RecoverPrompts, type SetupPrompts } from "./setupPrompts";

const DEFAULT_HOST = "localhost";
const DEFAULT_PORT = 5432;
const MAX_PORT = 65_535;
const DEFAULT_ADMINISTRATOR = "postgres";
const DEFAULT_DATABASE = "threshold";

const defaultLogins = { [loginKinds.owner]: "threshold_owner", [loginKinds.server]: "threshold_server" } as const;

const loginQuestions = {
  [loginKinds.owner]: "Login that owns the tables",
  [loginKinds.server]: "Login that the server uses"
} as const;

const mask = "*";

// One question after the other, in the order a person expects them.
const askAdministrator = async () => {
  const host = await input({ default: DEFAULT_HOST, message: "PostgreSQL host" });
  const port = await number({ default: DEFAULT_PORT, max: MAX_PORT, message: "Port", min: 1, required: true });
  const user = await input({ default: DEFAULT_ADMINISTRATOR, message: "Administrator of PostgreSQL" });
  const secret = await password({ mask, message: "Password of the administrator" });

  return { host, password: secret, port, user };
};

export const inquirerPrompts: SetupPrompts = {
  administrator: askAdministrator,
  confirm: async (steps) =>
    confirm({ default: true, message: `This will:\n${steps.map((step) => `  - ${step}`).join("\n")}\nGo on?` }),
  confirmAddress: async ({ serverLogin, settings, ...target }) =>
    confirm({
      default: false,
      message: [
        `This uses ${settings.join(", ")} of your environment or of .env. It sets up:`,
        ...describeTarget(target).map((line) => `  - ${line}`),
        ...(serverLogin === undefined ? [] : [`  - rights of a server for the login ${serverLogin}`]),
        "Go on?"
      ].join("\n")
    }),
  databaseName: async () => input({ default: DEFAULT_DATABASE, message: "Database" }),
  encrypt: async (host) =>
    confirm({ default: true, message: `Encrypt the connection to ${host}? The passwords cross the network.` }),
  loginName: async (kind) => input({ default: defaultLogins[kind], message: loginQuestions[kind] }),
  loginPassword: async ({ exists, login }) =>
    password({
      mask,
      message: exists
        ? `Password of the login ${login}, which exists`
        : `Password for the new login ${login} (empty generates one)`
    })
};

export const inquirerRecoverPrompts: RecoverPrompts = {
  confirmRecovery: async ({ settings }) =>
    confirm({
      default: false,
      message:
        settings.length === 0 ? "Go on?" : `This uses ${settings.join(", ")} of your environment or of .env. Go on?`
    })
};

// Ctrl+C at a prompt. The library tells it by the name of the error.
export const isCancelled = (error: unknown) => error instanceof Error && error.name === "ExitPromptError";
