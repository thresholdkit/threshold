import { expectTypeOf } from "vite-plus/test";

import { type CatalogAfter, defineMigration, type EmptyCatalog, type MigrationRunner } from "../migration";

// Forty migrations in a chain, the last one first: TypeScript then has to go through all of them at once, as it does when
// each is in a file of its own. From the first one on it takes them one by one, and no limit shows. They only create, as a
// rename hides the limit too.
const m40 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m39>>) =>
  t.step((t) => t.grants.create("grant-40", { type: "boolean" }))
);
const m39 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m38>>) =>
  t.step((t) => t.grants.create("grant-39", { type: "boolean" }))
);
const m38 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m37>>) =>
  t.step((t) => t.grants.create("grant-38", { type: "boolean" }))
);
const m37 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m36>>) =>
  t.step((t) => t.grants.create("grant-37", { type: "boolean" }))
);
const m36 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m35>>) =>
  t.step((t) => t.grants.create("grant-36", { type: "boolean" }))
);
const m35 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m34>>) =>
  t.step((t) => t.grants.create("grant-35", { type: "boolean" }))
);
const m34 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m33>>) =>
  t.step((t) => t.grants.create("grant-34", { type: "boolean" }))
);
const m33 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m32>>) =>
  t.step((t) => t.grants.create("grant-33", { type: "boolean" }))
);
const m32 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m31>>) =>
  t.step((t) => t.grants.create("grant-32", { type: "boolean" }))
);
const m31 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m30>>) =>
  t.step((t) => t.grants.create("grant-31", { type: "boolean" }))
);
const m30 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m29>>) =>
  t.step((t) => t.grants.create("grant-30", { type: "boolean" }))
);
const m29 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m28>>) =>
  t.step((t) => t.grants.create("grant-29", { type: "boolean" }))
);
const m28 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m27>>) =>
  t.step((t) => t.grants.create("grant-28", { type: "boolean" }))
);
const m27 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m26>>) =>
  t.step((t) => t.grants.create("grant-27", { type: "boolean" }))
);
const m26 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m25>>) =>
  t.step((t) => t.grants.create("grant-26", { type: "boolean" }))
);
const m25 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m24>>) =>
  t.step((t) => t.grants.create("grant-25", { type: "boolean" }))
);
const m24 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m23>>) =>
  t.step((t) => t.grants.create("grant-24", { type: "boolean" }))
);
const m23 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m22>>) =>
  t.step((t) => t.grants.create("grant-23", { type: "boolean" }))
);
const m22 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m21>>) =>
  t.step((t) => t.grants.create("grant-22", { type: "boolean" }))
);
const m21 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m20>>) =>
  t.step((t) => t.grants.create("grant-21", { type: "boolean" }))
);
const m20 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m19>>) =>
  t.step((t) => t.grants.create("grant-20", { type: "boolean" }))
);
const m19 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m18>>) =>
  t.step((t) => t.grants.create("grant-19", { type: "boolean" }))
);
const m18 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m17>>) =>
  t.step((t) => t.grants.create("grant-18", { type: "boolean" }))
);
const m17 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m16>>) =>
  t.step((t) => t.grants.create("grant-17", { type: "boolean" }))
);
const m16 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m15>>) =>
  t.step((t) => t.grants.create("grant-16", { type: "boolean" }))
);
const m15 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m14>>) =>
  t.step((t) => t.grants.create("grant-15", { type: "boolean" }))
);
const m14 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m13>>) =>
  t.step((t) => t.grants.create("grant-14", { type: "boolean" }))
);
const m13 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m12>>) =>
  t.step((t) => t.grants.create("grant-13", { type: "boolean" }))
);
const m12 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m11>>) =>
  t.step((t) => t.grants.create("grant-12", { type: "boolean" }))
);
const m11 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m10>>) =>
  t.step((t) => t.grants.create("grant-11", { type: "boolean" }))
);
const m10 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m9>>) =>
  t.step((t) => t.grants.create("grant-10", { type: "boolean" }))
);
const m9 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m8>>) =>
  t.step((t) => t.grants.create("grant-9", { type: "boolean" }))
);
const m8 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m7>>) =>
  t.step((t) => t.grants.create("grant-8", { type: "boolean" }))
);
const m7 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m6>>) =>
  t.step((t) => t.grants.create("grant-7", { type: "boolean" }))
);
const m6 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m5>>) =>
  t.step((t) => t.grants.create("grant-6", { type: "boolean" }))
);
const m5 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m4>>) =>
  t.step((t) => t.grants.create("grant-5", { type: "boolean" }))
);
const m4 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m3>>) =>
  t.step((t) => t.grants.create("grant-4", { type: "boolean" }))
);
const m3 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m2>>) =>
  t.step((t) => t.grants.create("grant-3", { type: "boolean" }))
);
const m2 = defineMigration((t: MigrationRunner<CatalogAfter<typeof m1>>) =>
  t.step((t) => t.grants.create("grant-2", { type: "boolean" }))
);
const m1 = defineMigration((t: MigrationRunner<EmptyCatalog>) =>
  t.step((t) => t.grants.create("grant-1", { type: "boolean" }))
);

type Keys = keyof CatalogAfter<typeof m40>["grants"];

expectTypeOf<"grant-1" | "grant-20" | "grant-40">().toExtend<Keys>();
expectTypeOf<"grant-41">().not.toExtend<Keys>();
