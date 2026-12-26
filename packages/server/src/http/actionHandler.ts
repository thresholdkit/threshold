import type { Context } from "hono";

import { actionErrors, type RouteDefinition, successStatuses } from "@thresholdkit/gateway";
import { z } from "zod";

import type { Threshold } from "../instance/createThreshold";

import { answerDoor, type AppEnv, callOf, fail, sendJson } from "./answers";
import { errorOf } from "./errorOf";
import { toDoorInput } from "./inputRefusal";
import { readInput } from "./readInput";
import { readTarget } from "./readTarget";

// The answer of an action that succeeded: what the route makes of the output, or the output itself.
const succeed = async ({ c, output, route }: { c: Context<AppEnv>; output: unknown; route: RouteDefinition }) => {
  if (route.respond === undefined) {
    return sendJson({ body: output, c, status: successStatuses.ok });
  }

  const answer = route.respond(output);

  if (answer.status === successStatuses.noContent) {
    return c.body(null, answer.status);
  }

  const body = route.response ? await z.parseAsync(route.response, answer.body) : answer.body;

  return sendJson({ body, c, status: answer.status });
};

export const toActionHandler =
  ({ route, threshold }: { route: RouteDefinition; threshold: Pick<Threshold, "act"> }) =>
  async (c: Context<AppEnv>) => {
    const params: Record<string, string> = c.req.param();
    const { input, refused } = toDoorInput(async () =>
      readInput({ params, queries: c.req.queries(), request: c.req.raw, route })
    );
    const call = callOf(c);
    const answer = await threshold.act({
      ...call,
      action: route.action.name,
      input,
      target: readTarget({ header: call.target, params, target: route.target })
    });

    return answerDoor({
      answer,
      c,
      refused,
      succeed: (result) =>
        result.ok
          ? succeed({ c, output: result.output, route })
          : fail({
              c,
              error: errorOf({ code: result.code, errors: [actionErrors.invalidInput, ...route.action.errors] })
            })
    });
  };
