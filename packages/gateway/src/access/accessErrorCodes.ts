export const accessErrorCodes = {
  bindingNotFound: "binding_not_found",
  conflict: "conflict",
  expiryInPast: "expiry_in_past",
  forbidden: "forbidden",
  keyNotFound: "key_not_found",
  kindMismatch: "kind_mismatch",
  ownerKey: "owner_key",
  roleInUse: "role_in_use",
  roleNotFound: "role_not_found",
  subjectNotFound: "subject_not_found"
} as const;
