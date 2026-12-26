import { type ConfigProblem, settingNames, errorCode } from "@thresholdkit/settings";
import { match, P } from "ts-pattern";

import { type SetupProblem, setupRefusals } from "./setupProblems";

const CERTIFICATE_HINT =
  "the server's certificate could not be verified. For a private certificate authority set NODE_EXTRA_CA_CERTS";
// The driver gives no code for it, only this message.
const NO_ENCRYPTION_MESSAGE = "The server does not support SSL connections";

// The messages of the driver can hold values of the settings, so none is printed.
const hints = new Map([
  ["28000", "the login was refused"],
  ["28P01", "the password was refused"],
  ["3D000", "the database does not exist"],
  ["42501", "the login lacks a right that the setup needs"],
  ["ECONNREFUSED", "nothing answers at that host and port"],
  ["ENOTFOUND", "the host is unknown"],
  ["CERT_HAS_EXPIRED", CERTIFICATE_HINT],
  ["DEPTH_ZERO_SELF_SIGNED_CERT", CERTIFICATE_HINT],
  ["ERR_TLS_CERT_ALTNAME_INVALID", CERTIFICATE_HINT],
  ["SELF_SIGNED_CERT_IN_CHAIN", CERTIFICATE_HINT],
  ["UNABLE_TO_GET_ISSUER_CERT_LOCALLY", CERTIFICATE_HINT],
  ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", CERTIFICATE_HINT]
]);

export const describeCause = (cause: unknown) => {
  const code = errorCode(cause);

  if (code === undefined) {
    return cause instanceof Error && cause.message === NO_ENCRYPTION_MESSAGE
      ? "the server does not accept encrypted connections"
      : "no answer";
  }

  const hint = hints.get(code);

  return hint === undefined ? code : `${hint} (${code})`;
};

// For the operator to run. It holds no password.
const createLoginText = (login: string) => `create role "${login.replaceAll('"', '""')}" login;`;

// `source` names where the connection of the setup came from: its settings, or the address that was typed.
// `serverSource` does the same for the server's login.
export const describeProblem = ({
  problem,
  serverSource = settingNames.databaseUrl,
  source
}: {
  problem: SetupProblem;
  serverSource?: string;
  source: string;
}) =>
  match(problem)
    .returnType<ConfigProblem>()
    .with({ cause: P.select(), code: setupRefusals.databaseUnreachable }, (cause) => ({
      message: `cannot connect: ${describeCause(cause)}`,
      setting: source
    }))
    .with({ code: setupRefusals.keyFileInTheWay, keyFile: P.select() }, (keyFile) => ({
      message: "is in the way, and the instance has no owner yet. Move or delete it. Nothing was changed.",
      setting: keyFile
    }))
    .with({ code: setupRefusals.keyNotWritten }, ({ cause, keyFile }) => ({
      message: `cannot be written: ${describeCause(cause)}. No owner was created.`,
      setting: keyFile
    }))
    .with({ code: setupRefusals.loginRefused }, ({ cause, login }) => ({
      message: `cannot connect: ${describeCause(cause)}. Nothing was changed.`,
      setting: login
    }))
    .with({ code: setupRefusals.notCreated }, ({ cause, leftBehind }) => ({
      message: `what is missing could not be created: ${describeCause(cause)}. ${
        leftBehind.length === 0 ? "Nothing was changed." : `Left behind, remove it by hand: ${leftBehind.join(", ")}.`
      }`,
      setting: source
    }))
    .with({ code: setupRefusals.rightMissing }, ({ login, right }) => ({
      message: `lacks the right to ${right}. Give an administrator that has it. Nothing was changed.`,
      setting: login
    }))
    .with({ code: setupRefusals.serverLoginMissing, login: P.select() }, (login) => ({
      message: `the login ${login} does not exist. Create it, give it a password and run the setup again:\n${createLoginText(login)}`,
      setting: serverSource
    }))
    .with({ code: setupRefusals.settingsFileInTheWay, settingsFile: P.select() }, (settingsFile) => ({
      message: `is in the way: it has no ${settingNames.databaseUrl}, and the setup never replaces a file. Move it. Nothing was changed.`,
      setting: settingsFile
    }))
    .with({ code: setupRefusals.socketPath }, () => ({
      message: "is a socket path, which the settings cannot hold. Give a host name or an IP address.",
      setting: source
    }))
    .with({ code: setupRefusals.storageRefused }, ({ cause, refusal, tracks }) => ({
      message: `the database was not migrated: ${refusal} (${tracks.join(", ")})${cause === undefined ? "" : `: ${describeCause(cause)}`}`,
      setting: source
    }))
    .with({ code: setupRefusals.twoDatabases }, ({ maintenance, server }) => ({
      message: `name two databases at one host and port: ${server} for the server and ${maintenance} for the maintenance. The setup would migrate one, and the server would start on the other. Give both the same database. Nothing was changed.`,
      setting: source
    }))
    .exhaustive();
