import { isTaken, type OwnerPolicy, ownerPolicies, probe, writeSecretFile } from "@thresholdkit/boot";
import { type Nullable, nook, ok, unique, type ReadonlyList } from "@thresholdkit/utilities";
import { match, P } from "ts-pattern";

import type { SetupComposition } from "./setupInstance";
import type { SetupPrompts } from "./setupPrompts";

import { isLocalHost, isSocketPath } from "./address";
import { ADMINISTRATION_DATABASE, askPlan, connectAs } from "./askPlan";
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

// The step of the first owner, or none where the setup cannot create one: then the instance has one.
const toOwnerSteps = ({
  keyFile,
  ownerPolicy,
  seedKeyName
}: {
  keyFile: string;
  ownerPolicy: OwnerPolicy;
  seedKeyName: string | undefined;
}) =>
  match({ ownerPolicy, seedKeyName })
    .returnType<string[]>()
    .with({ seedKeyName: P.select(P.string) }, (name) => [
      `create the first owner if there is none, from the seed key of ${name}`
    ])
    .with({ ownerPolicy: ownerPolicies.onStart, seedKeyName: undefined }, () => [
      `create the first owner if there is none, with its key in ${keyFile}`
    ])
    .with({ ownerPolicy: ownerPolicies.setupOnly, seedKeyName: undefined }, () => [])
    .exhaustive();

// What is about to change, for the person to agree to.
const toSteps = ({
  ownerSteps,
  parts: { database, owner, server },
  settingsFile
}: {
  ownerSteps: ReadonlyList<string>;
  parts: MissingParts;
  settingsFile: string;
}) => [
  ...unique([owner, server]).flatMap(({ exists, name }) => (!exists ? [`create the login ${name}`] : [])),
  ...(database.exists ? [] : [`create the database ${database.name}, owned by ${owner.name}`]),
  `write the settings, with the passwords, to ${settingsFile}`,
  `migrate the database ${database.name}`,
  ...(owner.name === server.name ? [] : [`give ${server.name} the rights of a server`]),
  ...ownerSteps
];

// The setup on a terminal: it asks for what it needs, shows what it will do and does it once that is agreed to.
export const setupByAsking = async ({
  composition,
  keyFile,
  ownerPolicy,
  prompts,
  report,
  seedKeyHash,
  seedKeyName,
  settingsFile
}: {
  composition: SetupComposition;
  keyFile: string;
  ownerPolicy: OwnerPolicy;
  prompts: SetupPrompts;
  report: (line: string) => void;
  seedKeyHash: Nullable<Buffer>;
  // The setting of the seed key and where it came from, when there is one.
  seedKeyName: string | undefined;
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

    const plan = await askPlan({
      address,
      administrator: administrator.user,
      db,
      keyFile,
      ownerPolicy,
      prompts,
      seedKeyHash
    });

    if (!plan.ok) {
      return refused(plan.problem, source);
    }

    const ownerSteps = toOwnerSteps({ keyFile, ownerPolicy, seedKeyName });

    if (!(await prompts.confirm(toSteps({ ownerSteps, parts: plan.parts, settingsFile })))) {
      report("Nothing was changed.");

      return ok();
    }

    const settings = toServerSettings({ address, parts: plan.parts });

    const created = await createMissing({
      db,
      parts: plan.parts,
      report,
      writeSettings: async () => {
        const written = await writeSecretFile({ content: toContent(settings), path: settingsFile });

        if (written.ok) {
          report(`Wrote the settings to ${settingsFile}`);
        }

        return written;
      }
    });

    if (!created.ok) {
      return refused({ cause: created.cause, code: setupRefusals.notCreated, leftBehind: created.leftBehind }, source);
    }

    return await setupFromSettings({
      composition,
      keyFile,
      ownerPolicy,
      report,
      seedKeyHash,
      seedKeyName,
      sources: [settings]
    });
  } finally {
    await db.destroy();
  }
};
