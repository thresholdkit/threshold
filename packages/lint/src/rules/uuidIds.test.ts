import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { uuidIds } from "./uuidIds.js";

RuleTester.describe = describe;
RuleTester.it = it;
const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });
const migrationFile = "/repo/packages/engine/src/migrations/001_create_plans.ts";
const otherFile = "/repo/packages/engine/src/plans/read.ts";

ruleTester.run("uuid-ids", uuidIds, {
  invalid: [
    {
      code: `table.addColumn("id", "varchar(26)");`,
      errors: [{ messageId: "useUuid" }],
      filename: migrationFile
    },
    {
      code: `table.addColumn("id", "char(26)");`,
      errors: [{ messageId: "useUuid" }],
      filename: migrationFile
    },
    {
      code: `const planUlid = makeId();`,
      errors: [{ messageId: "useUuid" }],
      filename: migrationFile
    }
  ],
  valid: [
    { code: `table.addColumn("id", "uuid");`, filename: migrationFile },
    { code: `table.addColumn("code", "varchar(36)");`, filename: migrationFile },
    { code: `table.addColumn("id", "varchar(26)");`, filename: otherFile }
  ]
});
