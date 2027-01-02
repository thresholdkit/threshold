import { ok } from "@thresholdkit/utilities";

import { ThresholdError } from "../client/thresholdError";
import { failed } from "./commandFailure";

// The one place where a thrown error of the client becomes a failure of the command.
export const askServer = async <Answer>(ask: () => Promise<Answer>) => {
  try {
    return ok({ answer: await ask() });
  } catch (error) {
    if (!(error instanceof ThresholdError)) {
      throw error;
    }

    return failed({ code: error.code, message: error.message, requestId: error.requestId });
  }
};
