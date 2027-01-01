import type { UnionOf } from "@thresholdkit/utilities";

// Why row level security does not hold a login.
export const loginFindings = {
  bypassesRls: "login_bypasses_rls",
  canBecomeSuperuser: "login_can_become_superuser",
  canBypassRls: "login_can_bypass_rls",
  ownsTables: "login_owns_tables",
  superuser: "login_is_superuser"
} as const;

export type LoginFinding = UnionOf<typeof loginFindings>;

const unprotected = "so row level security does not protect it";

const descriptions: Record<LoginFinding, string> = {
  [loginFindings.bypassesRls]: `the server's login has BYPASSRLS, ${unprotected}`,
  [loginFindings.canBecomeSuperuser]: `the server's login may switch to a superuser role, ${unprotected}`,
  [loginFindings.canBypassRls]: `the server's login may switch to a role with BYPASSRLS, ${unprotected}`,
  [loginFindings.ownsTables]: `the server's login owns tables of the app, or may act as their owner, ${unprotected}`,
  [loginFindings.superuser]: `the server's login is a superuser, ${unprotected}`
};

export const describeLoginFinding = (finding: LoginFinding) => descriptions[finding];
