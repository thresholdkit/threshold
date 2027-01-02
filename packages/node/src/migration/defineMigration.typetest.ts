import type { Nullable } from "@thresholdkit/utilities";

import { expectTypeOf } from "vite-plus/test";

import { type CatalogAfter, defineMigration, type EmptyCatalog, type MigrationRunner } from "../migration";

const MAX_DAYS = 365;
const MIN_STORAGE = 0.5;
const NUMBER = 123;

const first = defineMigration((t: MigrationRunner<EmptyCatalog>) =>
  t
    .step((t) => t.grants.create("sso", { description: "Single sign-on", type: "boolean" }))
    .step((t) => t.grants.create("history-days", { max: MAX_DAYS, min: 1, type: "number", valueType: "integer" }))
    .step((t) => t.grants.create("storage", { min: MIN_STORAGE, type: "number", valueType: "decimal" }))
    .step((t) => t.grants.create("tier", { options: ["standard", "priority"], type: "enum" }))
    .step((t) => t.grants.create("models", { options: ["gpt", "claude"], type: "enumSet" }))
);

type AfterFirst = CatalogAfter<typeof first>;

// The definitions are those that a read of the catalog answers: no description, and null for a bound that is not set.
expectTypeOf<AfterFirst["grants"]>().toEqualTypeOf<
  Readonly<{
    "history-days": Readonly<{ max: typeof MAX_DAYS; min: 1; type: "number"; valueType: "integer" }>;
    models: Readonly<{ options: readonly ["gpt", "claude"]; type: "enumSet" }>;
    sso: Readonly<{ type: "boolean" }>;
    storage: Readonly<{ max: null; min: typeof MIN_STORAGE; type: "number"; valueType: "decimal" }>;
    tier: Readonly<{ options: readonly ["standard", "priority"]; type: "enum" }>;
  }>
>();

// The next file starts where the one before it ends, and a renamed grant leaves its old key free.
const second = defineMigration((t: MigrationRunner<AfterFirst>) =>
  t
    .step((t) => t.grants.rename("sso", "single-sign-on"))
    .step((t) => t.grants.create("sso", { options: ["saml", "oidc"], type: "enumSet" }))
    .step((t) => t.grants.rename("single-sign-on", "sso.enabled"))
);

type AfterSecond = CatalogAfter<typeof second>["grants"];

expectTypeOf<keyof AfterSecond>().toEqualTypeOf<
  "history-days" | "models" | "sso" | "sso.enabled" | "storage" | "tier"
>();
expectTypeOf<AfterSecond["sso.enabled"]>().toEqualTypeOf<Readonly<{ type: "boolean" }>>();

// A file without steps leads to where it starts.
const empty = defineMigration((t: MigrationRunner<AfterFirst>) => t);

expectTypeOf<CatalogAfter<typeof empty>>().toEqualTypeOf<AfterFirst>();

// An optional bound is its number or null, since the caller may not have given it.
declare const optionalBounds: Readonly<{ max?: number; valueType: "integer" }>;

const optional = defineMigration((t: MigrationRunner<EmptyCatalog>) =>
  t.step((t) => t.grants.create("limit", { ...optionalBounds, type: "number" }))
);

expectTypeOf<CatalogAfter<typeof optional>["grants"]["limit"]["max"]>().toEqualTypeOf<Nullable<number>>();
expectTypeOf<CatalogAfter<typeof optional>["grants"]["limit"]["min"]>().toEqualTypeOf<null>();

// A number and the same text are one key.
type Numbered = Readonly<{ grants: Readonly<{ [NUMBER]: Readonly<{ type: "boolean" }> }> }>;

const renamedNumber = defineMigration((t: MigrationRunner<Numbered>) => t.step((t) => t.grants.rename("123", "456")));

expectTypeOf<keyof CatalogAfter<typeof renamedNumber>["grants"]>().toEqualTypeOf<"456">();

// A bound may be optional or chosen at runtime: only the bound is one of several, which is allowed.
const SMALL_LIMIT = 5;
const LARGE_LIMIT = 10;
declare const limit: number;
declare const isBig: boolean;

const runtimeBound = defineMigration((t: MigrationRunner<EmptyCatalog>) =>
  t.step((t) => t.grants.create("cap", { max: limit, min: 1, type: "number", valueType: "integer" }))
);

const chosenBound = defineMigration((t: MigrationRunner<EmptyCatalog>) =>
  t.step((t) =>
    t.grants.create("cap", { max: isBig ? SMALL_LIMIT : LARGE_LIMIT, type: "number", valueType: "integer" })
  )
);

expectTypeOf<CatalogAfter<typeof runtimeBound>["grants"]["cap"]["max"]>().toEqualTypeOf<number>();
expectTypeOf<CatalogAfter<typeof chosenBound>["grants"]["cap"]["max"]>().toEqualTypeOf<
  typeof SMALL_LIMIT | typeof LARGE_LIMIT
>();
