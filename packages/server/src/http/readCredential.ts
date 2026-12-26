import type { Nullable } from "@thresholdkit/utilities";

// One key, after the scheme of RFC 9110, which is not case-sensitive, and one or more spaces. A repeated header arrives joined with ", ", which
// does not match, so it is no credential.
const bearer = /^bearer +(?<key>[^\s,]+)$/iu;

export const readCredential = (authorization: Nullable<string>) => authorization?.match(bearer)?.groups?.key ?? null;
