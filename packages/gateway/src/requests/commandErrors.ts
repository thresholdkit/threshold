import { catalogReadErrorCodes, engineErrorCodes, type RunCommand, type RunResult } from "@thresholdkit/engine";
import { failureStatuses, systemStatuses } from "@thresholdkit/routes";

import { defineSystemErrors, type ErrorDefinition } from "../errors/defineErrors";

type CommandErrorCode = Extract<RunResult<RunCommand>, { ok: false }>["code"];

// What the engine's reading commands fail with. The engine knows nothing of HTTP, so their meaning is declared here.
export const commandErrors = defineSystemErrors({
  [engineErrorCodes.unauthorizedCall]: {
    code: engineErrorCodes.unauthorizedCall,
    // The Door issues every call that it runs, so this is a fault of the server.
    status: systemStatuses.internalError,
    summary: "The server could not authorize its own call."
  },
  [catalogReadErrorCodes.versionNotFound]: {
    code: catalogReadErrorCodes.versionNotFound,
    status: failureStatuses.notFound,
    summary: "The catalog has no such version."
  }
} satisfies { [Code in CommandErrorCode]: ErrorDefinition<Code> });
