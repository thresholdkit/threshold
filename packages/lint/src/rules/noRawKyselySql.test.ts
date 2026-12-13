import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import noRawKyselySql from "./noRawKyselySql.js";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });
const service = "/repo/apps/api/src/features/plans/services/readPlan/readPlan.ts";
const rawQuery = 'import { sql } from "kysely"; sql`select 1`;';
const rawCall = 'import { sql } from "kysely"; sql.raw("select 1");';

tester.run("no-raw-kysely-sql", noRawKyselySql, {
  invalid: [
    ...[
      rawCall,
      'import { sql } from "kysely"; sql.raw(runtimeValue);',
      'import { sql as query } from "kysely"; query.raw<number>(runtimeValue);',
      'import * as database from "kysely"; database.sql.raw("select 1");'
    ].map((code) => ({ code, errors: [{ messageId: "useBuilder" }], filename: service })),
    {
      code: rawQuery,
      errors: [{ messageId: "useBuilder" }],
      filename: service,
      name: "direct Kysely sql tag in a service"
    },
    {
      code: 'import { sql as query } from "kysely"; query<number>`select 1`;',
      errors: [{ messageId: "useBuilder" }],
      filename: "/repo/apps/api/src/features/plans/services/publish/services/check/check.ts",
      name: "aliased typed Kysely sql tag in a nested service"
    },
    {
      code: 'import * as kysely from "kysely"; kysely.sql`select 1`;',
      errors: [{ messageId: "useBuilder" }],
      filename: service,
      name: "Kysely namespace sql tag"
    },
    {
      code: rawQuery,
      errors: [{ messageId: "useBuilder" }],
      filename: "apps/api/src/features/plans/services/read.ts",
      name: "relative service path"
    },
    {
      code: rawQuery,
      errors: [{ messageId: "useBuilder" }],
      filename: String.raw`C:\repo\apps\api\src\features\plans\services\read.ts`,
      name: "Windows service path"
    }
  ],
  valid: [
    ...[
      "/repo/packages/postgres/src/expressions.ts",
      "/repo/apps/api/src/database/migrations/123_example.ts",
      "/repo/apps/api/src/features/plans/routes/read.ts",
      "/repo/apps/app/src/features/plans/services/read.ts",
      "/repo/packages/node/src/services/read.ts",
      "/repo/apps/api/src/features/plans/servicesExtra/read.ts",
      "/repo/other-apps/api/src/features/plans/services/read.ts"
    ].flatMap((filename) => [rawQuery, rawCall].map((code) => ({ code, filename }))),
    { code: 'import { sql } from "another-library"; sql.raw("select 1");', filename: service },
    { code: 'const sql = other; sql.raw("select 1");', filename: service },
    {
      code: 'import { sql } from "kysely"; function run(sql) { return sql.raw("select 1"); }',
      filename: service
    },
    {
      code: 'import { sql as query } from "kysely"; { const query = other; query.raw("select 1"); }',
      filename: service
    },
    {
      code: 'import * as database from "kysely"; function run(database) { return database.sql.raw("select 1"); }',
      filename: service
    },
    { code: 'import * as database from "another-library"; database.sql.raw("select 1");', filename: service },
    { code: 'import { sql } from "kysely"; other.sql.raw("select 1");', filename: service },
    { code: 'import { sql } from "kysely"; sql.val("value");', filename: service },
    {
      code: 'import * as database from "kysely"; database.sql.ref("id"); database.sql.val("value");',
      filename: service
    },
    { code: 'import { sql } from "another-library"; sql`select 1`;', filename: service },
    { code: "const sql = String.raw; sql`hello`;", filename: service },
    {
      code: 'import { sql } from "kysely"; function run(sql) { return sql`hello`; }',
      filename: service
    },
    {
      code: 'import { sql as query } from "kysely"; { const query = String.raw; query`hello`; }',
      filename: service
    },
    {
      code: 'import * as kysely from "kysely"; function run(kysely) { return kysely.sql`hello`; }',
      filename: service
    },
    { code: 'import { sql } from "kysely"; other.sql`hello`;', filename: service },
    { code: 'import { sql } from "kysely"; sql.ref("id");', filename: service },
    { code: 'import * as kysely from "another-library"; kysely.sql`hello`;', filename: service }
  ]
});
