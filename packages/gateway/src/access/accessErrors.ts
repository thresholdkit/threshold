import { failureStatuses } from "@thresholdkit/routes";

import { defineErrors } from "../errors/defineErrors";

export const accessErrors = defineErrors({
  bindingNotFound: {
    code: "binding_not_found",
    status: failureStatuses.notFound,
    summary: "The scope has no such role binding."
  },
  conflict: { code: "conflict", status: failureStatuses.conflict, summary: "This exists already." },
  expiryInPast: {
    code: "expiry_in_past",
    status: failureStatuses.unprocessableContent,
    summary: "The expiry time is in the past."
  },
  keyNotFound: { code: "key_not_found", status: failureStatuses.notFound, summary: "There is no such API key here." },
  ownerKey: {
    code: "owner_key",
    status: failureStatuses.conflict,
    summary: "The key is an owner. Transfer what it owns before you revoke it."
  },
  roleInUse: {
    code: "role_in_use",
    status: failureStatuses.conflict,
    summary: "The role is still assigned. Remove its assignments first."
  },
  roleNotFound: { code: "role_not_found", status: failureStatuses.notFound, summary: "There is no such role here." },
  subjectNotFound: {
    code: "subject_not_found",
    status: failureStatuses.notFound,
    summary: "The receiver of the role does not exist or is no longer active."
  }
});
