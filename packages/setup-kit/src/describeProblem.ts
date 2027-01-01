import { describeCause, describeOwnerRefusal } from "@thresholdkit/boot";
import { type ConfigProblem, settingNames } from "@thresholdkit/settings";
import { match, P } from "ts-pattern";

import { type SetupAction, setupActions, type SetupProblem, setupRefusals } from "./setupProblems";

// What would go wrong with two databases.
const twoDatabasesRisks: Record<SetupAction, string> = {
  [setupActions.recover]: "The recovery would change one, and the server might use the other.",
  [setupActions.setup]: "The setup would migrate one, and the server would start on the other."
};

// For the operator to run. It holds no password.
const createLoginText = (login: string) => `create role "${login.replaceAll('"', '""')}" login;`;

// `source` names where the connection of the setup came from: its settings, or the address that was typed.
// `serverSource` does the same for the server's login.
export const describeProblem = ({
  problem,
  seedKeyName = settingNames.seedKeyHash,
  serverSource = settingNames.databaseUrl,
  source
}: {
  problem: SetupProblem;
  seedKeyName?: string;
  serverSource?: string;
  source: string;
}) =>
  match(problem)
    .returnType<ConfigProblem>()
    .with({ code: setupRefusals.bootRefused }, ({ module, refusal }) => ({
      message: `the boot check refused the setup: ${refusal}. No owner was created.`,
      setting: module
    }))
    .with({ cause: P.select(), code: setupRefusals.databaseUnreachable }, (cause) => ({
      message: `cannot connect: ${describeCause(cause)}`,
      setting: source
    }))
    .with({ code: setupRefusals.keyFileInTheWay }, ({ code, keyFile }) => ({
      // The file can appear after the database was migrated, so the migration may have happened.
      message: `${describeOwnerRefusal({ code })} No owner was created.`,
      setting: keyFile
    }))
    .with({ code: setupRefusals.keyNotWritten }, ({ cause, code, keyFile }) => ({
      message: describeOwnerRefusal({ cause, code }),
      setting: keyFile
    }))
    .with({ code: setupRefusals.loginNotOwner }, () => ({
      message: describeOwnerRefusal({ code: setupRefusals.loginNotOwner }),
      setting: settingNames.databaseMaintenanceUrl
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
    .with({ code: setupRefusals.seedKeyInactive }, () => ({
      message: `${describeOwnerRefusal({ code: setupRefusals.seedKeyInactive })} No owner was created.`,
      setting: seedKeyName
    }))
    .with({ code: setupRefusals.seedKeyRequired }, () => ({
      message: `${describeOwnerRefusal({ code: setupRefusals.seedKeyRequired })} Nothing was changed.`,
      setting: seedKeyName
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
    .with({ code: setupRefusals.twoDatabases }, ({ action, maintenance, server }) => ({
      message: `name two databases at one host and port: ${server} for the server and ${maintenance} for the maintenance. ${twoDatabasesRisks[action]} Give both the same database. Nothing was changed.`,
      setting: source
    }))
    .exhaustive();
