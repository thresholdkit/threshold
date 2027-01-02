import type { ApplyRequest } from "@thresholdkit/migration-protocol";

import { applyErrorCodes, applyMessageTypes } from "@thresholdkit/domain";
import {
  type FailureOutput,
  MINUTE,
  MS_PER_SECOND,
  nook,
  type Nullable,
  ok,
  type SuccessOutput,
  type UnionOf
} from "@thresholdkit/utilities";
import { z } from "zod";

import type { Settings } from "../client/readSettings";

import { requestIdOf, unreachable } from "../api/send";
import { ThresholdError, type ThresholdErrorCode, thresholdErrorCodes } from "../client/thresholdError";
import { catalogApply } from "../gen/rootApi";

// The server stops an apply after 10 minutes. The margin lets its answer arrive.
const APPLY_TIMEOUT_MINUTES = 11;
const APPLY_TIMEOUT_SECONDS = (APPLY_TIMEOUT_MINUTES * MINUTE) / MS_PER_SECOND;

// With one of these causes no connection was made, so nothing was sent.
const neverSentCauses = new Set(["EAI_AGAIN", "ECONNREFUSED", "ENOTFOUND", "UND_ERR_CONNECT_TIMEOUT"]);
const causeSchema = z.object({ code: z.string() });
const SERVER_ERROR = 500;
const REDIRECTION = 300;

// Not the strict schemas of the protocol: a later server adds fields, kinds of message and codes.
const warningSchema = z.object({ code: z.string(), message: z.string(), opId: z.int().optional() });

const doneSchema = z.object({
  after: z.int().nullable(),
  // Absent from a server that does not agree on steps, which the command says in place of losing the line.
  agreement: z.string().optional(),
  type: z.literal(applyMessageTypes.done),
  warnings: z.array(warningSchema)
});

const issueSchema = z.object({ message: z.string() });

const errorSchema = z.object({
  code: z.string().min(1),
  detail: z.string().catch(""),
  id: z.int().optional(),
  issues: z.array(issueSchema).catch([]),
  type: z.literal(applyMessageTypes.error)
});

const lineSchema = z.discriminatedUnion("type", [doneSchema, errorSchema]);

export type Done = z.infer<typeof doneSchema>;

/** `unknown` where the server may have committed: nothing tells whether the file is applied. */
export const applyFailures = { refused: "refused", unknown: "unknown" } as const;

type Failure = Readonly<{
  code: ThresholdErrorCode;
  kind: UnionOf<typeof applyFailures>;
  message: string;
  requestId: Nullable<string>;
  step: Nullable<number>;
}>;

type ApplyOutput =
  | SuccessOutput<{ done: ReadonlyArray<Done> }>
  | FailureOutput<Failure & { done: ReadonlyArray<Done> }>;

// Only a dry run is sure to have changed nothing when the answer does not say.
const unsure = (isDryRun: boolean) => (isDryRun ? applyFailures.refused : applyFailures.unknown);

// What arrived of the answer, and what broke it off.
const readStream = async (response: Response) => {
  const decoder = new TextDecoder();
  let text = "";

  try {
    for await (const chunk of response.body ?? []) {
      text += decoder.decode(chunk, { stream: true });
    }
  } catch (error) {
    return { fault: { error }, text };
  }

  return { fault: null, text };
};

// Null for a line that this version does not read, such as a half line or a message of a newer kind.
const parseLine = (line: string) => {
  try {
    return lineSchema.safeParse(JSON.parse(line)).data ?? null;
  } catch {
    return null;
  }
};

const failureOfThrown = ({ error, isDryRun }: { error: ThresholdError; isDryRun: boolean }): Failure => {
  const { code, message, requestId, status } = error;
  const cause = causeSchema.safeParse(error.cause).data;
  const isRefused =
    status === null
      ? cause !== undefined && neverSentCauses.has(cause.code)
      : status >= REDIRECTION && status < SERVER_ERROR;

  return { code, kind: isRefused ? applyFailures.refused : unsure(isDryRun), message, requestId, step: null };
};

// The issues tell what `invalid_configuration` refuses; its detail does not.
const describeRefusal = ({ code, detail, issues }: z.infer<typeof errorSchema>) =>
  code === applyErrorCodes.invalidConfiguration
    ? [detail, ...issues.map(({ message }) => message)].filter(Boolean).join(": ")
    : detail;

const send = async ({ request, settings }: { request: ApplyRequest; settings: Settings }) => {
  try {
    return ok({ answer: await catalogApply(request, { settings, timeoutSeconds: APPLY_TIMEOUT_SECONDS }) });
  } catch (error) {
    if (!(error instanceof ThresholdError)) {
      throw error;
    }

    return nook({ error });
  }
};

// Sends one apply and says how it ended for each file. A dry run ends each file with its own `done`.
export const requestApply = async ({
  request,
  settings
}: {
  request: ApplyRequest;
  settings: Settings;
}): Promise<ApplyOutput> => {
  const { dryRun: isDryRun, files } = request;
  const sent = await send({ request, settings });

  if (!sent.ok) {
    return nook({ done: [], ...failureOfThrown({ error: sent.error, isDryRun }) });
  }

  const { headers, status } = sent.answer;
  const requestId = requestIdOf({ headers, key: settings.key });
  // A server that answers 2xx with anything else gives no stream, whatever the generated type says.
  const { stream } = sent.answer;

  if (!(stream instanceof Response)) {
    return nook({
      code: thresholdErrorCodes.invalidResponse,
      done: [],
      kind: unsure(isDryRun),
      message: "The answer of the server is not the stream of an apply.",
      requestId,
      step: null
    });
  }

  const { fault, text } = await readStream(stream);
  const lines = text.split("\n").flatMap((line) => parseLine(line) ?? []);
  const done = lines.filter((line) => line.type === applyMessageTypes.done);

  if (done.length >= files.length) {
    return ok({ done });
  }

  const refusal = lines.find((line) => line.type === applyMessageTypes.error);

  if (refusal !== undefined) {
    // The server also says `internal_error` when the confirmation of a commit is lost.
    const isInternal = refusal.code === applyErrorCodes.internalError;

    return nook({
      code: refusal.code,
      done,
      kind: isInternal ? unsure(isDryRun) : applyFailures.refused,
      message: describeRefusal(refusal),
      requestId,
      step: refusal.id ?? null
    });
  }

  const broken =
    fault === null
      ? {
          code: thresholdErrorCodes.invalidResponse,
          message: "The answer of the server ended without a result."
        }
      : unreachable({ error: fault.error, status, timeoutSeconds: APPLY_TIMEOUT_SECONDS });

  return nook({ code: broken.code, done, kind: unsure(isDryRun), message: broken.message, requestId, step: null });
};
