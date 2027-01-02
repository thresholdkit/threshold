import { nook, type Nullable } from "@thresholdkit/utilities";

import type { ThresholdErrorCode } from "../client/thresholdError";

// The codes of the command, beside those of the client and the server.
export const commandErrorCodes = {
  fileNotGenerated: "file_not_generated",
  invalidConfig: "invalid_config",
  invalidMigration: "invalid_migration",
  invalidName: "invalid_name",
  migrationMissing: "migration_missing",
  missingArgument: "missing_argument",
  missingSetting: "missing_setting",
  outcomeUnknown: "outcome_unknown",
  readFailed: "read_failed",
  unknownArgument: "unknown_argument",
  unknownCommand: "unknown_command",
  unknownOption: "unknown_option",
  unreadableGrant: "unreadable_grant",
  writeFailed: "write_failed"
} as const satisfies Record<string, Lowercase<string>>;

// A failure that the command reports. Its message never holds a value of a setting.
export const failed = ({
  code,
  message,
  requestId = null
}: {
  code: ThresholdErrorCode;
  message: string;
  requestId?: Nullable<string>;
}) => nook({ failure: { code, message, requestId } });

export type CommandFailure = ReturnType<typeof failed>["failure"];
