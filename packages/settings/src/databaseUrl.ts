import type { PoolConnection } from "@thresholdkit/postgres";

import { type Nullable, type UnionOf, unique } from "@thresholdkit/utilities";
import { z } from "zod";

// Null for a value that is not percent-encoded correctly.
const decode = (value: string): Nullable<string> => {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
};

export const DEFAULT_DATABASE_PORT = 5432;

// libpq's allow, prefer and verify-ca are left out: pg 8 reads the last two as verify-full, and libpq checks less than
// that.
const sslModes = {
  disable: "disable",
  noVerify: "no-verify",
  require: "require",
  verifyFull: "verify-full"
} as const;

// Written out, so that NODE_TLS_REJECT_UNAUTHORIZED cannot switch the check off.
const checked = { rejectUnauthorized: true } as const;

const sslByMode = {
  [sslModes.disable]: false,
  [sslModes.noVerify]: { rejectUnauthorized: false },
  // pg reads require as verify-full. Other clients check less, never more.
  [sslModes.require]: checked,
  [sslModes.verifyFull]: checked
} as const satisfies Record<UnionOf<typeof sslModes>, PoolConnection["ssl"]>;

const unreadable = "is not a PostgreSQL URL: postgres://user@host:port/database";

// One part between each separator. An unencoded "/", "?" or "#" in a password ends the host early and moves the
// rest behind it, where a message about a parameter would print it, so such a URL counts as unreadable.
const SEPARATORS_IN_PLACE = /^[^:]+:\/\/[^/?#]*(?:\/[^/?#]*)?(?:\?[^#@]*)?$/;

const encoded = (message: string) =>
  z.string().transform((value, context) => {
    const decoded = decode(value);

    if (decoded === null) {
      context.addIssue({ code: "custom", message });
      return z.NEVER;
    }

    return decoded;
  });

const required = (message: string) => encoded(message).pipe(z.string().min(1, message));

const sslModeMessage = `has an unsupported sslmode: use one of ${Object.values(sslModes).join(", ")}, once`;

// A parameter's name comes from the URL too, where a wrongly encoded password can end up, so it is not repeated.
const unknownParameterMessage = "has an unsupported parameter, only sslmode is allowed";

export const hostSchema = z.string("is required").regex(/^[^%/@]+$/, "needs a host name or an IP address");

export const sslModeSchema = z.enum(sslModes, { error: sslModeMessage }).transform((mode) => sslByMode[mode]);

const partsSchema = z.object({
  database: required("needs a database that is percent-encoded correctly"),
  host: hostSchema,
  password: encoded("has a password that is not percent-encoded correctly"),
  port: z.string().transform(Number).pipe(z.number().min(1, "has port 0")),
  query: z.strictObject(
    {
      sslmode: sslModeSchema.optional()
    },
    { error: ({ code }) => (code === "unrecognized_keys" ? unknownParameterMessage : undefined) }
  ),
  user: required("needs a user that is percent-encoded correctly")
});

// Whether the text of a URL, which may be one that cannot be read, has an sslmode.
export const namesSslMode = (value: string) => /[?&]sslmode\b/i.test(value);

// A repeated parameter becomes a list, which no parameter accepts.
const toQuery = (parameters: URLSearchParams) =>
  Object.fromEntries(
    unique(parameters.keys()).map((name) => {
      const values = parameters.getAll(name);

      return [name, values.length === 1 ? values[0] : values];
    })
  );

const toParts = (value: string) => {
  const { hostname, password, pathname, port, searchParams, username } = new URL(value);

  return {
    database: pathname.slice(1),
    // An IPv6 address keeps its brackets in a URL.
    host: hostname.replace(/^\[|\]$/g, ""),
    password,
    port: port || String(DEFAULT_DATABASE_PORT),
    query: toQuery(searchParams),
    user: username
  };
};

// The parts of a connection that the URL names. Without a port it means the default one, as everywhere. A password and an
// sslmode are left out when it has none.
export const databaseUrlSchema = z
  .url({ error: unreadable, protocol: /^postgres(?:ql)?$/ })
  .pipe(z.string().regex(SEPARATORS_IN_PLACE, unreadable))
  .transform(toParts)
  .pipe(partsSchema)
  .transform(({ password, query: { sslmode }, ...address }) => ({
    ...address,
    ...(password !== "" && { password }),
    ...(sslmode !== undefined && { ssl: sslmode })
  }));
