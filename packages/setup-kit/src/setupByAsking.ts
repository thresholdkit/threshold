import { isTaken, writeSecretFile } from "@thresholdkit/boot";
import { nook, ok, unique } from "@thresholdkit/utilities";

import type { SetupComposition } from "./setupInstance";
import type { SetupPrompts } from "./setupPrompts";

import { isLocalHost, isSocketPath } from "./address";
import { ADMINISTRATION_DATABASE, askPlan, connectAs } from "./askPlan";
import { probe } from "./connection";
import { createMissing, type MissingParts } from "./createMissing";
import { describeProblem } from "./describeProblem";
import { toServerSettings } from "./serverSettings";
import { setupFromSettings } from "./setupFromSettings";
import { type SetupProblem, setupRefusals } from "./setupProblems";

// A connection that leaves this machine carries the passwords over a network, so the person is asked about it.
export const askEncryption = async ({ host, prompts }: { host: string; prompts: Pick<SetupPrompts, "encrypt"> }) =>
  !isLocalHost(host) && prompts.encrypt(host);

const toContent = (settings: Record<string, string>) =>
  [
    "# Written by the setup. It holds passwords: keep it private.",
    ...Object.entries(settings).map(([name, value]) => `${name}=${value}`),
    ""
  ].join("\n");

// What is about to change, for the person to agree to.
const toSteps = ({
  keyFile,
  parts: { database, owner, server },
  settingsFile
}: {
  keyFile: string;
  parts: MissingParts;
  settingsFile: string;
}) => [
  ...unique([owner, server]).flatMap(({ exists, name }) => (!exists ? [`create the login ${name}`] : [])),
  ...(database.exists ? [] : [`create the database ${database.name}, owned by ${owner.name}`]),
  `write the settings, with the passwords, to ${settingsFile}`,
  `migrate the database ${database.name}`,
  ...(owner.name === server.name ? [] : [`give ${server.name} the rights of a server`]),
  `create the first owner if there is none, with its key in ${keyFile}`
];

// The setup on a terminal: it asks for what it needs, shows what it will do and does it once that is agreed to.
export const setupByAsking = async ({
  composition,
  keyFile,
  prompts,
  report,
  settingsFile
}: {
  composition: SetupComposition;
  keyFile: string;
  prompts: SetupPrompts;
  report: (line: string) => void;
  settingsFile: string;
}) => {
  const refused = (problem: SetupProblem, source: string) => nook({ problems: [describeProblem({ problem, source })] });

  if (await isTaken(settingsFile)) {
    return refused({ code: setupRefusals.settingsFileInTheWay, settingsFile }, settingsFile);
  }

  const administrator = await prompts.administrator();
  const { host, port } = administrator;
  const source = `${host}:${port}`;

  if (isSocketPath(host)) {
    return refused({ code: setupRefusals.socketPath }, host);
  }

  const address = { encrypted: await askEncryption({ host, prompts }), host, port };
  const db = connectAs({ ...administrator, ...address, database: ADMINISTRATION_DATABASE });

  try {
    const reached = await probe(db);

    if (!reached.ok) {
      return refused({ cause: reached.cause, code: setupRefusals.databaseUnreachable }, source);
    }

    const plan = await askPlan({ address, administrator: administrator.user, db, keyFile, prompts });

    if (!plan.ok) {
      return refused(plan.problem, source);
    }

    if (!(await prompts.confirm(toSteps({ keyFile, parts: plan.parts, settingsFile })))) {
      report("Nothing was changed.");

      return ok();
    }

    const settings = toServerSettings({ address, parts: plan.parts });

    const created = await createMissing({
      db,
      parts: plan.parts,
      report,
      writeSettings: async () => {
        await writeSecretFile({ content: toContent(settings), path: settingsFile });
        report(`Wrote the settings to ${settingsFile}`);
      }
    });

    if (!created.ok) {
      return refused({ cause: created.cause, code: setupRefusals.notCreated, leftBehind: created.leftBehind }, source);
    }

    return await setupFromSettings({ composition, keyFile, report, sources: [settings] });
  } finally {
    await db.destroy();
  }
};
