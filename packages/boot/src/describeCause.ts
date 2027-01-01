import { errorCode } from "@thresholdkit/settings";

const CERTIFICATE_HINT =
  "the server's certificate could not be verified. For a private certificate authority set NODE_EXTRA_CA_CERTS";
export const INSUFFICIENT_PRIVILEGE = "42501";
// The driver gives no code for it, only this message.
const NO_ENCRYPTION_MESSAGE = "The server does not support SSL connections";

// The messages of the driver can hold values of the settings, so none is printed.
const hints = new Map([
  ["28000", "the login was refused"],
  ["28P01", "the password was refused"],
  ["3D000", "the database does not exist"],
  [INSUFFICIENT_PRIVILEGE, "the login lacks a needed right"],
  ["55P03", "gave up waiting for a lock that another session holds. Try again once it is free"],
  ["ECONNREFUSED", "nothing answers at that host and port"],
  ["ENOTFOUND", "the host is unknown"],
  ["CERT_HAS_EXPIRED", CERTIFICATE_HINT],
  ["DEPTH_ZERO_SELF_SIGNED_CERT", CERTIFICATE_HINT],
  ["ERR_TLS_CERT_ALTNAME_INVALID", CERTIFICATE_HINT],
  ["SELF_SIGNED_CERT_IN_CHAIN", CERTIFICATE_HINT],
  ["UNABLE_TO_GET_ISSUER_CERT_LOCALLY", CERTIFICATE_HINT],
  ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", CERTIFICATE_HINT]
]);

export const describeCause = (cause: unknown) => {
  const code = errorCode(cause);

  if (code === undefined) {
    return cause instanceof Error && cause.message === NO_ENCRYPTION_MESSAGE
      ? "the server does not accept encrypted connections"
      : "no answer";
  }

  const hint = hints.get(code);

  return hint === undefined ? code : `${hint} (${code})`;
};
