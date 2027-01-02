import { isTaken } from "@thresholdkit/boot";
import {
  connectionSettings,
  type Environment,
  readSettings,
  seedKeySettings,
  type SettingName,
  type ConfigProblem
} from "@thresholdkit/settings";
import {
  type FailureOutput,
  nook,
  ok,
  type SuccessOutput,
  type UnionOf,
  unique,
  type ReadonlyList
} from "@thresholdkit/utilities";
import { match } from "ts-pattern";

import type { RecoverPrompts } from "./setupPrompts";

import { openMaintenance, readConnection } from "./connectFromSettings";
import { defineUnnoticed } from "./defineUnnoticed";
import { describeRecoverProblem } from "./describeRecoverProblem";
import { describeTarget } from "./describeTarget";
import { type RecoverComposition, recoverInstance } from "./recoverInstance";
import { type RecoverProblem, recoverRefusals } from "./recoverProblems";
import { setupActions } from "./setupProblems";

const consents = { declined: "declined", given: "given", unaskable: "unaskable" } as const;

// What is about to change, for the person to agree to.
const toSteps = ({ keyFile, revokeOthers }: { keyFile: string; revokeOthers: boolean }) => [
  `make a new key the owner of the instance, and write it to ${keyFile}`,
  ...(revokeOthers
    ? [
        "move to it every scope that the old owner or a key bound at the instance owns",
        "revoke the old owner's key and every other key bound at the instance: they stop working"
      ]
    : [
        "move to it every scope that the old owner holds",
        "revoke no key: the old owner's key stops being the owner, and keeps the roles that it is bound to"
      ])
];

// The recovery takes no seed key, so what a source says about one is nothing to refuse.
const withoutSeedKey = (source: Environment): Environment => ({
  ...source,
  ...Object.fromEntries(seedKeySettings.map((setting) => [setting, undefined]))
});

const askConsent = async ({
  isTerminal,
  prompts,
  settings,
  yes
}: {
  isTerminal: boolean;
  prompts: RecoverPrompts;
  settings: ReadonlyList<string>;
  yes: boolean;
}) =>
  match({ isTerminal, yes })
    .returnType<Promise<UnionOf<typeof consents>>>()
    .with({ yes: true }, async () => consents.given)
    .with({ isTerminal: false, yes: false }, async () => consents.unaskable)
    .with({ isTerminal: true, yes: false }, async () =>
      (await prompts.confirmRecovery({ settings })) ? consents.given : consents.declined
    )
    .exhaustive();

// The recovery of the owner, on settings as the setup reads them. It says what it will do, and does it only with `yes`
// or, on a terminal, once that is agreed to.
export const runRecover = async ({
  composition,
  env,
  envFile,
  given = {},
  isTerminal,
  keyFile,
  prompts,
  report,
  revokeOthers,
  settingsFile,
  yes
}: {
  composition: RecoverComposition;
  env: Environment;
  // The file that `--env-file` names.
  envFile?: string;
  // The values given as arguments.
  given?: Readonly<Partial<Record<SettingName, string>>>;
  isTerminal: boolean;
  keyFile: string;
  prompts: RecoverPrompts;
  report: (line: string) => void;
  revokeOthers: boolean;
  settingsFile: string;
  // Agreed to before it was asked.
  yes: boolean;
}): Promise<SuccessOutput | FailureOutput<{ problems: ReadonlyList<ConfigProblem> }>> => {
  const read = await readSettings({
    defaultFile: settingsFile,
    env,
    envFile,
    given,
    names: [...connectionSettings]
  });

  if (!read.ok) {
    return read;
  }

  const { file, isFileNamed, sourceNames, sources } = read;
  const connection = readConnection({
    action: setupActions.recover,
    sourceNames,
    sources: sources.map(withoutSeedKey)
  });

  if (!connection.ok) {
    return connection;
  }

  const { maintenance, named, namedSettings, origins, passwordSetting, target } = connection;
  const source = namedSettings(origins.maintenance);
  const refused = (problem: RecoverProblem) => nook({ problems: [describeRecoverProblem({ problem, source })] });

  report(`Recovering the owner of ${describeTarget(target).join("; ")}.`);

  // Before anything is asked or changed. The write refuses a file that appears later.
  if (await isTaken(keyFile)) {
    return refused({ code: recoverRefusals.keyFileInTheWay, keyFile });
  }

  report(["This will:", ...toSteps({ keyFile, revokeOthers }).map((step) => `  - ${step}`)].join("\n"));

  const hasArguments = envFile !== undefined || Object.keys(given).length > 0;
  const isUnnoticed = defineUnnoticed({ env, file, hasArguments, isFileNamed, sources });
  const consent = await askConsent({
    isTerminal,
    prompts,
    // Before it connects, so that no password goes to an address that the person does not know of.
    settings: unique(
      [...origins.database, ...origins.maintenance].flatMap((origin) => (isUnnoticed(origin) ? [named(origin)] : []))
    ),
    yes
  });

  const recover = async () => {
    const opened = await openMaintenance({ maintenance, passwordSetting, report });

    if (!opened.ok) {
      return opened;
    }

    const { db } = opened;

    try {
      const result = await recoverInstance({ composition, db, keyFile, report, revokeOthers });

      return result.ok ? ok() : refused(result.problem);
    } finally {
      await db.destroy();
    }
  };

  return match(consent)
    .with(consents.given, recover)
    .with(consents.declined, async () => {
      report("Nothing was changed.");

      return ok();
    })
    .with(consents.unaskable, async () => refused({ code: recoverRefusals.confirmationRequired }))
    .exhaustive();
};
