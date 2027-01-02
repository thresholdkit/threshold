import { catalogCommands } from "@thresholdkit/engine";
import { actionErrors, type CatalogRoute } from "@thresholdkit/gateway";
import { successStatuses } from "@thresholdkit/routes";
import { ok } from "@thresholdkit/utilities";
import { match } from "ts-pattern";

import type { Threshold } from "../instance/createThreshold";

import { answerDoor, type AppContext, callOf, fail, sendJson } from "./answers";
import { createFailureReport, toLines } from "./applyStream";
import { checked, toQuery } from "./checked";
import { APPLY_CONTENT_TYPE } from "./contentTypes";
import { errorOf } from "./errorOf";
import { headerNames } from "./headerNames";
import { toDoorInput } from "./inputRefusal";
import { readBody } from "./readBody";

const BYTES_PER_MIB = 1_048_576;
// An apply request bounds neither its files nor their ops, so this is a size for migrations written by people.
const APPLY_BODY_LIMIT_MIB = 4;
// One dry run holds every pending file, so a long history has to fit.
const APPLY_BODY_LIMIT = APPLY_BODY_LIMIT_MIB * BYTES_PER_MIB;

type CatalogOperation = CatalogRoute["action"];

type Operation<Name extends CatalogOperation["name"]> = Extract<CatalogOperation, { name: Name }>;

type Serving = {
  onError: (a: { error: Error; requestId: string }) => void;
  threshold: Pick<Threshold, "apply" | "run">;
};

const readCatalog = async (
  c: AppContext,
  { operation, threshold }: Serving & { operation: Operation<typeof catalogCommands.read> }
) => {
  const { input, refused } = toDoorInput(async () => {
    const query = await checked({ schema: operation.input, value: toQuery(c.req.queries()) });

    return query.ok ? ok({ input: { version: query.value.version ?? null } }) : query;
  });
  const answer = await threshold.run({ ...callOf(c), action: operation.name, input });

  return answerDoor({
    answer,
    c,
    refused,
    succeed: (result) =>
      result.ok
        ? sendJson({ body: result.catalog, c, status: successStatuses.ok })
        : fail({ c, error: errorOf({ code: result.code, errors: [actionErrors.invalidInput, ...operation.errors] }) })
  });
};

const readLedger = async (
  c: AppContext,
  { operation, threshold }: Serving & { operation: Operation<typeof catalogCommands.ledger> }
) => {
  const { input, refused } = toDoorInput(async () => {
    const query = await checked({ schema: operation.input, value: toQuery(c.req.queries()) });

    return query.ok ? ok({ input: {} }) : query;
  });
  const answer = await threshold.run({ ...callOf(c), action: operation.name, input });

  return answerDoor({
    answer,
    c,
    refused,
    succeed: (result) =>
      result.ok
        ? sendJson({ body: result.ledger, c, status: successStatuses.ok })
        : fail({ c, error: errorOf({ code: result.code, errors: [actionErrors.invalidInput, ...operation.errors] }) })
  });
};

const applyMigrations = async (
  c: AppContext,
  { onError, operation, threshold }: Serving & { operation: Operation<typeof catalogCommands.apply> }
) => {
  const { requestId } = c.var;
  const leave = new AbortController();
  const signal = AbortSignal.any([c.req.raw.signal, leave.signal]);
  const { input, refused } = toDoorInput(async () => {
    const read = await readBody({ limit: APPLY_BODY_LIMIT, request: c.req.raw });

    if (!read.ok) {
      return read;
    }

    // The Door parses the request again. It is checked here because only here the refused fields are known.
    const accepted = await checked({ schema: operation.input, value: read.body });

    return accepted.ok ? ok({ input: read.body }) : accepted;
  });
  const report = createFailureReport((error) => onError({ error, requestId }));
  const answer = await threshold.apply({ ...callOf(c), input, onFailure: report, signal });

  return answerDoor({
    answer,
    c,
    refused,
    succeed: (result) =>
      result.ok
        ? c.body(
            toLines({
              leave,
              messages: result.messages,
              report,
              signal
            }),
            successStatuses.ok,
            { [headerNames.contentType]: APPLY_CONTENT_TYPE }
          )
        : fail({ c, error: actionErrors.invalidInput })
  });
};

export const toCatalogHandler =
  ({ operation, ...serving }: Serving & { operation: CatalogOperation }) =>
  async (c: AppContext) =>
    match(operation)
      .with({ name: catalogCommands.apply }, (apply) => applyMigrations(c, { ...serving, operation: apply }))
      .with({ name: catalogCommands.ledger }, (ledger) => readLedger(c, { ...serving, operation: ledger }))
      .with({ name: catalogCommands.read }, (read) => readCatalog(c, { ...serving, operation: read }))
      .exhaustive();
