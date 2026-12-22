import type { Nullable } from "@thresholdkit/utilities";

import { P, match } from "ts-pattern";

export const dbErrorCodes = {
  checkViolation: "23514",
  foreignKeyViolation: "23503",
  queryCanceled: "57014",
  uniqueViolation: "23505"
} as const;

// Class 22 and 23 errors come from the data, not from the server failing.
export const dbErrorClasses = {
  dataException: "22",
  integrityConstraintViolation: "23"
} as const;

const SQLSTATE_CLASS_LENGTH = 2;
const DATA_FAULT_CLASSES = new Set<string>([dbErrorClasses.dataException, dbErrorClasses.integrityConstraintViolation]);

// Postgres reports SQLSTATE and Node reports errno names (ENOSPC) in the same `code` property.
export const getErrorCode = (error: unknown) =>
  match(error)
    .returnType<Nullable<string>>()
    .with(P.intersection(P.instanceOf(Error), { code: P.select(P.string) }), (code) => code)
    .otherwise(() => null);

export const getErrorConstraint = (error: unknown) =>
  match(error)
    .returnType<Nullable<string>>()
    .with(P.intersection(P.instanceOf(Error), { constraint: P.select(P.string) }), (constraint) => constraint)
    .otherwise(() => null);

export const isDataFault = (error: unknown): boolean =>
  DATA_FAULT_CLASSES.has(getErrorCode(error)?.slice(0, SQLSTATE_CLASS_LENGTH) ?? "");
