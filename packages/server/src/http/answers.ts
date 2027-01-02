import type { Nullable, ReadonlyList } from "@thresholdkit/utilities";
import type { Context } from "hono";

import {
  actionErrors,
  type ErrorDefinition,
  gateErrors,
  type GateRefusal,
  httpErrors,
  type Notice
} from "@thresholdkit/gateway";
import { type RouteResponse } from "@thresholdkit/routes";

import type { FailureBody } from "./failureBody";
import type { InputRefusal } from "./inputRefusal";

import { JSON_CONTENT_TYPE } from "./contentTypes";
import { errorOf } from "./errorOf";
import { headerNames } from "./headerNames";
import { noticeHeader } from "./noticeHeader";
import { readCredential } from "./readCredential";

export type AppEnv = { Variables: { requestId: string } };

export type AppContext = Context<AppEnv>;

type SuccessStatus = Extract<RouteResponse, { body: unknown }>["status"];

const gateDeclarations = gateErrors.all();
const refusalDeclarations = [actionErrors.invalidInput, httpErrors.bodyTooLarge];

export const fail = ({
  c,
  error,
  ...details
}: Pick<FailureBody, "fields" | "reason" | "supportedVersions"> & { c: AppContext; error: ErrorDefinition }) =>
  c.json(
    { code: error.code, message: error.summary, ...details, requestId: c.var.requestId } satisfies FailureBody,
    error.status
  );

export const sendJson = ({ body, c, status }: { body: unknown; c: AppContext; status: SuccessStatus }) =>
  c.body(JSON.stringify(body), status, { [headerNames.contentType]: JSON_CONTENT_TYPE });

// Who asks. The Door judges both.
export const callOf = (c: AppContext) => ({
  credential: readCredential(c.req.header(headerNames.authorization) ?? null),
  requestId: c.var.requestId,
  target: c.req.header(headerNames.target) ?? null
});

const addNotices = ({ c, notices }: { c: AppContext; notices: ReadonlyList<Notice> }) => {
  for (const notice of notices) {
    c.header(headerNames.notice, noticeHeader(notice), { append: true });
  }
};

const refuse = ({ c, refusal }: { c: AppContext; refusal: GateRefusal }) => {
  const error = errorOf({ code: refusal.code, errors: gateDeclarations });

  if (refusal.code === gateErrors.admissionDenied.code) {
    addNotices({ c, notices: refusal.notices });

    return fail({ c, error, reason: refusal.reason });
  }

  if (refusal.code === gateErrors.unauthenticated.code) {
    c.header(headerNames.wwwAuthenticate, "Bearer");
  }

  return fail({ c, error });
};

// What every answer of the Door has in common: the gate's refusal, else the notices and then the request's own refusal
// or what `succeed` makes of the result.
export const answerDoor = async <Result>({
  answer,
  c,
  refused,
  succeed
}: {
  c: AppContext;
  answer: GateRefusal | { notices: ReadonlyList<Notice>; ok: true; result: Result };
  refused: () => Nullable<InputRefusal>;
  succeed: (result: Result) => Promise<Response> | Response;
}) => {
  if (!answer.ok) {
    return refuse({ c, refusal: answer });
  }

  addNotices({ c, notices: answer.notices });
  const refusal = refused();

  if (refusal === null) {
    return succeed(answer.result);
  }

  const { code, ok: _, ...details } = refusal;

  return fail({ c, ...details, error: errorOf({ code, errors: refusalDeclarations }) });
};
