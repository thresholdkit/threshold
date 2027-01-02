import type { ApplyCommand } from "@thresholdkit/engine";
import type { TestDatabase } from "@thresholdkit/postgres-testkit";
import type { Nullable } from "@thresholdkit/utilities";

import { composition } from "@thresholdkit/community";
import { hashValue } from "@thresholdkit/migration-protocol";
import { createPool } from "@thresholdkit/postgres";
import { createThreshold } from "@thresholdkit/server";
import { readConfig, readSecrets, settingNames } from "@thresholdkit/settings";
import { assert } from "vite-plus/test";
import { z } from "zod";

const CHECKSUM_LENGTH = 64;
// For the requests that no agreement is compared for: those refused before it, and those only answered by status.
const NO_AGREEMENT = "0".repeat(CHECKSUM_LENGTH);
const limits = { connectionTimeoutMillis: 5000, idleTimeoutMillis: 1000, max: 5, maxLifetimeSeconds: 60 } as const;

// Adds to each operation the hash that it is sent with.
const withHashes = async <Entry extends { op: object }>(entries: ReadonlyArray<Entry>) =>
  Promise.all(entries.map(async (entry) => ({ ...entry, hash: await hashValue(entry.op) })));

// One operation that creates a grant. A key can be created once, so each migration of an instance needs its own.
export const createGrantOps = async (key: string) =>
  (await withHashes([
    { id: 1, op: { definition: "grant", key, op: "create", spec: { type: "boolean" } }, path: `grant:${key}` } as const
  ])) satisfies ApplyCommand["request"]["files"][number]["ops"];

export const applyRequest = {
  dryRun: false,
  expectedHeadVersion: null,
  files: [
    {
      agreement: NO_AGREEMENT,
      checksum: "a".repeat(CHECKSUM_LENGTH),
      migration: "001-first",
      ops: await createGrantOps("sso")
    }
  ]
} as const satisfies ApplyCommand["request"];

export const createHistoryDays = {
  definition: "grant",
  description: "How far back the history goes",
  key: "history-days",
  op: "create",
  spec: { max: 90, type: "number", valueType: "integer" }
} as const satisfies ApplyCommand["request"]["files"][number]["ops"][number]["op"];

// One migration with these operations, numbered in order. A later migration of an instance names the version it expects.
export const applyRequestOf = async ({
  expectedHeadVersion = applyRequest.expectedHeadVersion,
  migration = applyRequest.files[0].migration,
  ops
}: {
  expectedHeadVersion?: ApplyCommand["request"]["expectedHeadVersion"];
  migration?: string;
  ops: ReadonlyArray<object>;
}) => ({
  ...applyRequest,
  expectedHeadVersion,
  files: [
    {
      ...applyRequest.files[0],
      migration,
      ops: await withHashes(ops.map((op, index) => ({ id: index + 1, op, path: "grant:x" })))
    }
  ]
});

// The request as a dry run: its files carry no agreement.
export const dryRunOf = <File extends { agreement?: string }>({
  files,
  ...request
}: {
  dryRun: boolean;
  expectedHeadVersion: Nullable<number>;
  files: ReadonlyArray<File>;
}) => ({ ...request, dryRun: true, files: files.map(({ agreement: _agreement, ...file }) => file) });

const agreedSchema = z.object({ agreement: z.string(), type: z.literal("done") });

// The request to execute after a dry run answered these messages, and null where it did not agree to it.
export const agreedBy = <File extends { agreement?: string }>({
  answers,
  request
}: {
  answers: ReadonlyArray<unknown>;
  request: Parameters<typeof dryRunOf<File>>[0];
}) => {
  const [agreement] = answers.flatMap((answer) => agreedSchema.safeParse(answer).data?.agreement ?? []);

  return agreement === undefined ? null : { ...request, files: request.files.map((file) => ({ ...file, agreement })) };
};

// Does the dry run that an execution starts with, over HTTP. Where `agreed` is null, `checked` says why.
export const agreeOn = async <File extends { agreement?: string }>({
  request,
  send
}: {
  request: Parameters<typeof dryRunOf<File>>[0];
  send: (body: unknown) => Promise<Response>;
}) => {
  const checked = await send(dryRunOf(request));
  const text = checked.ok ? await checked.clone().text() : "";
  const answers = text.split("\n").flatMap((line) => (line ? [JSON.parse(line) as unknown] : []));

  return { agreed: agreedBy({ answers, request }), checked };
};

// The dry run and then the execution. Where the dry run does not agree, its answer.
export const applyAgreed = async <File extends { agreement?: string }>(given: Parameters<typeof agreeOn<File>>[0]) => {
  const { agreed, checked } = await agreeOn(given);

  return agreed === null ? checked : given.send(agreed);
};

// The caller ends the pool.
export const createTestPool = ({ database, host, password, port, user }: TestDatabase["connection"]) => {
  const pool = createPool({
    connection: { database, host, port, ssl: false, user },
    limits,
    password: async () => password
  });

  pool.on("error", () => undefined);

  return pool;
};

// The app's instance, from settings as an operator gives them. The caller closes it.
export const startTestThreshold = async ({ database, host, password, port, user }: TestDatabase["connection"]) => {
  const settings = readConfig([
    {
      [settingNames.databasePassword]: password,
      [settingNames.databaseUrl]: `postgres://${user}@${host}:${port}/${database}`
    }
  ]);

  assert(settings.ok);

  const read = await readSecrets({
    locations: { [settingNames.databasePassword]: settings.config.database.password },
    onReadError: () => undefined
  });

  assert(read.ok);

  return createThreshold({
    composition,
    config: settings.config,
    onPoolError: () => undefined,
    secrets: read.secrets
  });
};
