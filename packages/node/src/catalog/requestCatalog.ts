import { MS_PER_SECOND, type Nullable } from "@thresholdkit/utilities";
import { z } from "zod";

import type { Settings } from "../client/readSettings";

import { ThresholdError, thresholdErrorCodes } from "../client/thresholdError";
import { parseCatalog } from "./parseCatalog";

const CATALOG_PATH = "/threshold/v1/catalog";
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

const send = async ({ host, key, target }: Settings) => {
  try {
    return await fetch(`${host}${CATALOG_PATH}`, {
      headers: {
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

// Reads the grants of the catalog, and its version, from the server, or throws a `ThresholdError`.
export const requestCatalog = async (settings: Settings) => {
  const response = await send(settings);
  const { ok, status } = response;
  // Nothing that the server or a proxy sends back may carry the key into an error.
  const redact = (value: Nullable<string>) => value?.replaceAll(settings.key, "[key]") ?? null;
  const requestId = redact(response.headers.get(REQUEST_ID_HEADER));
  const text = await response.text().catch((error: unknown) => {
    throw unreachable({ error, requestId, status });
  });
  const body = parseJson(text);

  if (!ok) {
    const refusal = refusalSchema.safeParse(body);

    if (refusal.success) {
      throw new ThresholdError({
        code: refusal.data.code.replaceAll(settings.key, "[key]"),
        message: redact(refusal.data.message ?? null) ?? `The server refused the request with status ${status}.`,
        requestId: redact(refusal.data.requestId ?? null) ?? requestId,
        status
      });
    }
  }

  const catalog = ok ? parseCatalog(body) : null;

  if (catalog === null) {
    throw new ThresholdError({
      code: thresholdErrorCodes.invalidResponse,
      message: `The answer with status ${status} is not one of a Threshold server. Check the setting \`host\`.`,
      requestId,
      status
    });
  }

  return { ...catalog, requestId, status };
};
