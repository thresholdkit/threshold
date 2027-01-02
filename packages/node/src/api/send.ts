import { MS_PER_SECOND, type Nullable } from "@thresholdkit/utilities";
import { z } from "zod";

import type { Settings } from "../client/readSettings";

import { ThresholdError, thresholdErrorCodes } from "../client/thresholdError";

const REQUEST_ID_HEADER = "Threshold-Request-Id";
const TARGET_HEADER = "Threshold-Target";
const TIMEOUT_SECONDS = 30;
// The answer of an apply: one JSON line for each message, sent while the server works.
const STREAM_CONTENT_TYPE = "application/x-ndjson";

// The body of a refusal of the server, of which only the code is required.
const refusalSchema = z.object({
  code: z.string().min(1),
  message: z.string().optional().catch(undefined),
  requestId: z.string().optional().catch(undefined)
});

// Only the code of the cause, such as `ECONNREFUSED`, is kept of an error of `fetch`: its message can quote the headers.
const networkFaultSchema = z.object({ cause: z.object({ code: z.string().regex(/^[A-Z][A-Z\d_]*$/) }) });
const timeoutSchema = z.object({ name: z.literal("TimeoutError") });

export const unreachable = ({
  error,
  requestId = null,
  status = null,
  timeoutSeconds = TIMEOUT_SECONDS
}: {
  error: unknown;
  requestId?: Nullable<string>;
  status?: Nullable<number>;
  timeoutSeconds?: number;
}) => {
  const fault = networkFaultSchema.safeParse(error);
  const cause = fault.success ? fault.data.cause : undefined;
  const reason = cause === undefined ? "" : ` (${cause.code})`;
  const broken =
    status === null ? `The server could not be reached${reason}.` : `The answer of the server broke off${reason}.`;

  return new ThresholdError({
    cause,
    code: thresholdErrorCodes.unreachable,
    message: timeoutSchema.safeParse(error).success ? `The server did not answer in ${timeoutSeconds} s.` : broken,
    requestId,
    status
  });
};

export const invalidResponse = ({ requestId, status }: { requestId: Nullable<string>; status: number }) =>
  new ThresholdError({
    code: thresholdErrorCodes.invalidResponse,
    message: `The answer with status ${status} is not one of a Threshold server. Check the setting \`host\`.`,
    requestId,
    status
  });

export const requestIdOf = ({ headers, key }: { headers: Headers; key: string }) =>
  headers.get(REQUEST_ID_HEADER)?.replaceAll(key, "[key]") ?? null;

const request = async ({
  path,
  settings,
  timeoutSeconds,
  ...init
}: RequestInit & { path: string; settings: Settings; timeoutSeconds: number }) => {
  const { host, key, target } = settings;

  try {
    return await fetch(`${host}${path}`, {
      ...init,
      headers: {
        ...Object.fromEntries(new Headers(init.headers)),
        Accept: "application/json",
        Authorization: `Bearer ${key}`,
        ...(target === null ? {} : { [TARGET_HEADER]: target })
      },
      // A redirect is answered as it is, so the key goes to the given host only, and its status can be told.
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutSeconds * MS_PER_SECOND)
    });
  } catch (error) {
    throw unreachable({ error, timeoutSeconds });
  }
};

// Undefined for a text that is not JSON. The error of the parser quotes the text, so it is not kept.
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// The server of a request, which a generated function passes on and declares as optional.
type SendOptions = RequestInit & { settings?: Settings; timeoutSeconds?: number };

// Sends each request of `gen/rootApi.ts`, or throws a `ThresholdError`. The body of an answer is what the server sent,
// unchecked: its generated type is only what this version expects. A stream is returned unread, as `stream`.
export const send = async <Answer>(
  path: string,
  { settings, timeoutSeconds = TIMEOUT_SECONDS, ...init }: SendOptions = {}
): Promise<Answer> => {
  if (settings === undefined) {
    throw new TypeError(`The request of ${path} has no settings.`);
  }

  const response = await request({ ...init, path, settings, timeoutSeconds });
  const { headers, ok, status } = response;
  // Nothing that the server or a proxy sends back may carry the key into an error.
  const redact = (value: Nullable<string>) => value?.replaceAll(settings.key, "[key]") ?? null;
  const requestId = requestIdOf({ headers, key: settings.key });

  if (ok && headers.get("Content-Type")?.startsWith(STREAM_CONTENT_TYPE)) {
    return { headers, status, stream: response } as Answer;
  }

  const text = await response.text().catch((error: unknown) => {
    throw unreachable({ error, requestId, status, timeoutSeconds });
  });
  const data = parseJson(text);

  if (ok) {
    return { data, headers, status } as Answer;
  }

  const refusal = refusalSchema.safeParse(data);

  if (!refusal.success) {
    throw invalidResponse({ requestId, status });
  }

  throw new ThresholdError({
    code: refusal.data.code.replaceAll(settings.key, "[key]"),
    message: redact(refusal.data.message ?? null) ?? `The server refused the request with status ${status}.`,
    requestId: redact(refusal.data.requestId ?? null) ?? requestId,
    status
  });
};
