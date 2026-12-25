import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import noRawKyselySql from "./noRawKyselySql";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });
const source = "/repo/packages/engine/src/plans/y.ts";
const nestedSource = "/repo/packages/engine/src/plans/nested/deeper/read.ts";
const rawQuery = 'import { sql } from "kysely"; sql`select 1`;';
const rawCall = 'import { sql } from "kysely"; sql.raw("select 1");';

tester.run("no-raw-kysely-sql", noRawKyselySql, {
  invalid: [
    ...[
      rawCall,
      'import { sql } from "kysely"; sql.raw(runtimeValue);',
      'import { sql as query } from "kysely"; query.raw<number>(runtimeValue);',
      'import * as database from "kysely"; database.sql.raw("select 1");'
    ].map((code) => ({ code, errors: [{ messageId: "useBuilder" }], filename: source })),
    {
      code: rawQuery,
      errors: [{ messageId: "useBuilder" }],
      filename: source,
      name: "direct Kysely sql tag in package source"
    },
    {
      code: 'import { sql as query } from "kysely"; query<number>`select 1`;',
      errors: [{ messageId: "useBuilder" }],
      filename: nestedSource,
      name: "aliased typed Kysely sql tag at depth"
    },
    {
      code: 'import * as kysely from "kysely"; kysely.sql`select 1`;',
      errors: [{ messageId: "useBuilder" }],
      filename: source,
      name: "Kysely namespace sql tag"
    },
    {
      code: rawQuery,
      errors: [{ messageId: "useBuilder" }],
      filename: "/repo/packages/postgres-testkit/src/other/createDatabase.ts",
      name: "same call outside an expressions directory"
    },
    {
      code: rawQuery,
      errors: [{ messageId: "useBuilder" }],
      filename: "packages/node/src/services/read.ts",
      name: "relative package path"
    },
    {
      code: rawQuery,
      errors: [{ messageId: "useBuilder" }],
      filename: String.raw`C:\repo\packages\engine\src\plans\read.ts`,
      name: "Windows package path"
    },
    {
      code: rawQuery,
      errors: [{ messageId: "useBuilder" }],
      filename: "/repo/apps/server/src/features/orders/services/read.ts",
      name: "app source"
    },
    {
      code: rawQuery,
      errors: [{ messageId: "useBuilder" }],
      filename: "/repo/products/one/apps/server/src/features/orders/services/read.ts",
      name: "apps folder below another folder"
    }
  ],
  valid: [
    { code: rawQuery, filename: "/repo/packages/engine/src/migrations/123_example.ts", name: "migration file" },
    { code: rawCall, filename: "/repo/packages/engine/src/migrations/123_example.ts", name: "migration raw call" },
    {
      code: rawQuery,
      filename: "/repo/packages/postgres-testkit/src/expressions/createDatabase.ts",
      name: "expression helper"
    },
    {
      code: rawCall,
      filename: "/repo/packages/postgres-testkit/src/expressions/nested/dropDatabase.ts",
      name: "nested expression helper raw call"
    },
    { code: rawQuery, filename: "/repo/packages/engine/src/plans/read.test.ts", name: "unit test file" },
    {
      code: rawQuery,
      filename: "/repo/packages/engine/src/plans/read.integration.test.ts",
      name: "integration test file"
    },
    { code: rawQuery, filename: "/repo/packages/engine/src/plans/read.benchmark.ts", name: "benchmark file" },
    {
      code: rawQuery,
      filename: "/repo/apps/backend/src/database/migrations/123_example.ts",
      name: "app migration file"
    },
    {
      code: rawCall,
      filename: "/repo/apps/backend/src/database/migrations/123_example.ts",
      name: "app migration raw call"
    },
    {
      code: rawQuery,
      filename: "/repo/apps/backend/src/database/expressions/createOrder.ts",
      name: "app expression helper"
    },
    { code: rawQuery, filename: "/repo/apps/backend/src/orders/read.test.ts", name: "app unit test file" },
    { code: rawQuery, filename: "/repo/other-apps/server/src/features/read.ts", name: "other-apps folder prefix" },
    { code: rawQuery, filename: "/repo/other-packages/engine/src/plans/read.ts", name: "other folder prefix" },
    { code: rawQuery, filename: "/repo/packages/engine/lib/read.ts", name: "outside src" },
    { code: rawQuery, filename: "/repo/apps/server/lib/read.ts", name: "app outside src" },
    { code: 'import { sql } from "another-library"; sql.raw("select 1");', filename: source },
    { code: 'const sql = other; sql.raw("select 1");', filename: source },
    {
      code: 'import { sql } from "kysely"; function run(sql) { return sql.raw("select 1"); }',
      filename: source
    },
    {
      code: 'import { sql as query } from "kysely"; { const query = other; query.raw("select 1"); }',
      filename: source
    },
    {
      code: 'import * as database from "kysely"; function run(database) { return database.sql.raw("select 1"); }',
      filename: source
    },
    { code: 'import * as database from "another-library"; database.sql.raw("select 1");', filename: source },
    { code: 'import { sql } from "kysely"; other.sql.raw("select 1");', filename: source },
    { code: 'import { sql } from "kysely"; sql.val("value");', filename: source },
    {
      code: 'import * as database from "kysely"; database.sql.ref("id"); database.sql.val("value");',
      filename: source
    },
    { code: 'import { sql } from "another-library"; sql`select 1`;', filename: source },
    { code: "const sql = String.raw; sql`hello`;", filename: source },
    {
      code: 'import { sql } from "kysely"; function run(sql) { return sql`hello`; }',
      filename: source
    },
    {
      code: 'import { sql as query } from "kysely"; { const query = String.raw; query`hello`; }',
      filename: source
    },
    {
      code: 'import * as kysely from "kysely"; function run(kysely) { return kysely.sql`hello`; }',
      filename: source
    },
    { code: 'import { sql } from "kysely"; other.sql`hello`;', filename: source },
    { code: 'import { sql } from "kysely"; sql.ref("id");', filename: source },
    { code: 'import * as kysely from "another-library"; kysely.sql`hello`;', filename: source }
  ]
});
