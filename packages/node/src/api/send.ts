import { MS_PER_SECOND, type Nullable } from "@thresholdkit/utilities";
import { z } from "zod";

import type { Settings } from "../client/readSettings";

import { ThresholdError, thresholdErrorCodes } from "../client/thresholdError";

const REQUEST_ID_HEADER = "Threshold-Request-Id";
const TARGET_HEADER = "Threshold-Target";
const TIMEOUT_SECONDS = 30;

// The body of a refusal of the server, of which only the code is required.
const refusalSchema = z.object({
  code: z.string().min(1),
  message: z.string().optional().catch(undefined),
  requestId: z.string().optional().catch(undefined)
});

// Only the code of the cause, such as `ECONNREFUSED`, is kept of an error of `fetch`: its message can quote the headers.
const networkFaultSchema = z.object({ cause: z.object({ code: z.string().regex(/^[A-Z][A-Z\d_]*$/) }) });
const timeoutSchema = z.object({ name: z.literal("TimeoutError") });

const describeFault = ({ error, hasAnswer }: { error: unknown; hasAnswer: boolean }) => {
  if (timeoutSchema.safeParse(error).success) {
    return `The server did not answer in ${TIMEOUT_SECONDS} s.`;
  }

  const fault = networkFaultSchema.safeParse(error);
  const reason = fault.success ? ` (${fault.data.cause.code})` : "";

  return hasAnswer ? `The answer of the server broke off${reason}.` : `The server could not be reached${reason}.`;
};

const unreachable = ({
  error,
  requestId = null,
  status = null
}: {
  error: unknown;
  requestId?: Nullable<string>;
  status?: Nullable<number>;
}) =>
  new ThresholdError({
    code: thresholdErrorCodes.unreachable,
    message: describeFault({ error, hasAnswer: status !== null }),
    requestId,
    status
  });

export const invalidResponse = ({ requestId, status }: { requestId: Nullable<string>; status: number }) =>
  new ThresholdError({
    code: thresholdErrorCodes.invalidResponse,
    message: `The answer with status ${status} is not one of a Threshold server. Check the setting \`host\`.`,
    requestId,
    status
  });

export const requestIdOf = ({ headers, key }: { headers: Headers; key: string }) =>
  headers.get(REQUEST_ID_HEADER)?.replaceAll(key, "[key]") ?? null;

const request = async ({ path, settings, ...init }: RequestInit & { path: string; settings: Settings }) => {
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
      signal: AbortSignal.timeout(TIMEOUT_SECONDS * MS_PER_SECOND)
    });
  } catch (error) {
    throw unreachable({ error });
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
type SendOptions = RequestInit & { settings?: Settings };

// Sends each request of `gen/rootApi.ts`, or throws a `ThresholdError`. The body of an answer is what the server sent,
// unchecked: its generated type is only what this version expects.
export const send = async <Answer>(path: string, { settings, ...init }: SendOptions = {}): Promise<Answer> => {
  if (settings === undefined) {
    throw new TypeError(`The request of ${path} has no settings.`);
  }

  const response = await request({ ...init, path, settings });
  const { headers, ok, status } = response;
  // Nothing that the server or a proxy sends back may carry the key into an error.
  const redact = (value: Nullable<string>) => value?.replaceAll(settings.key, "[key]") ?? null;
  const requestId = requestIdOf({ headers, key: settings.key });
  const text = await response.text().catch((error: unknown) => {
    throw unreachable({ error, requestId, status });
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
