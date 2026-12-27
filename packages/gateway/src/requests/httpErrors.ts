import { failureStatuses, systemStatuses } from "@thresholdkit/routes";

import { defineSystemErrors } from "../errors/defineErrors";

// What HTTP itself adds to the errors of the gate and of the actions. It is declared here, so that the checks of a
// composition hold these codes too.
export const httpErrors = defineSystemErrors({
  bodyTooLarge: {
    code: "body_too_large",
    status: systemStatuses.contentTooLarge,
    summary: "The body of the request is too large."
  },
  internalError: {
    code: "internal_error",
    status: systemStatuses.internalError,
    summary: "An unexpected error happened."
  },
  methodNotAllowed: {
    code: "method_not_allowed",
    status: systemStatuses.methodNotAllowed,
    summary: "The path does not take this method."
  },
  notFound: { code: "not_found", status: failureStatuses.notFound, summary: "There is nothing at this path." },
  unsupportedApiVersion: {
    code: "unsupported_api_version",
    status: failureStatuses.notFound,
    summary: "The server does not have this version of the API."
  }
});
