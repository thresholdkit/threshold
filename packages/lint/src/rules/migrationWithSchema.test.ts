import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { migrationWithSchema } from "./migrationWithSchema";

RuleTester.describe = describe;
RuleTester.it = it;
const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });
const migrationFile = "/repo/packages/engine/src/migrations/001_create_plans.ts";
const otherFile = "/repo/packages/engine/src/plans/read.ts";

ruleTester.run("migration-with-schema", migrationWithSchema, {
  invalid: [
    {
      code: `db.schema.createTable("plans").execute();`,
      errors: [{ messageId: "missingWithSchema" }],
      filename: migrationFile
    },
    {
      code: `db.withSchema(schemaName).schema.createTable("plans").execute();`,
      errors: [{ messageId: "missingWithSchema" }],
      filename: migrationFile
    },
    {
      code: `db.withSchema("threshold").schema.createTable("plans").execute();`,
      errors: [{ messageId: "missingWithSchema" }],
      filename: migrationFile
    }
  ],
  valid: [
    { code: `db.withSchema(THRESHOLD_SCHEMA).schema.createTable("plans").execute();`, filename: migrationFile },
    { code: `db.schema.createTable("plans").execute();`, filename: otherFile },
    { code: `other.schema.createTable("plans").execute();`, filename: migrationFile }
  ]
});
