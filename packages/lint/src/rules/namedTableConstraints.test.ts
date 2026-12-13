import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { namedTableConstraints } from "./namedTableConstraints.js";

RuleTester.describe = describe;
RuleTester.it = it;
const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });
const migrationFile = "/repo/packages/engine/src/migrations/001_create_plans.ts";
const otherFile = "/repo/packages/engine/src/plans/read.ts";

ruleTester.run("named-table-constraints", namedTableConstraints, {
  invalid: [
    {
      code: `table.addColumn("name", "text", (column) => column.unique());`,
      errors: [{ messageId: "columnLevelConstraint" }],
      filename: migrationFile
    },
    {
      code: `table.addColumn("owner_id", "uuid", (column) => column.references("owners.id"));`,
      errors: [{ messageId: "columnLevelConstraint" }],
      filename: migrationFile
    },
    {
      code: `table.addColumn("owner_id", "uuid", (column) => column.references("owners.id").onDelete("set null"));`,
      errors: [{ messageId: "nullingForeignKeyAction" }, { messageId: "columnLevelConstraint" }],
      filename: migrationFile
    },
    {
      code: `table.addForeignKeyConstraint("plans_owner_fk", ["owner_id"], "owners", ["id"]).onDelete("set default");`,
      errors: [{ messageId: "nullingForeignKeyAction" }],
      filename: migrationFile
    }
  ],
  valid: [
    { code: `table.addColumn("id", "uuid", (column) => column.primaryKey());`, filename: migrationFile },
    { code: `table.addUniqueConstraint("plans_name_key", ["name"]);`, filename: migrationFile },
    {
      code: `table.addForeignKeyConstraint("plans_owner_fk", ["owner_id"], "owners", ["id"]).onDelete("cascade");`,
      filename: migrationFile
    },
    { code: `column.unique();`, filename: otherFile }
  ]
});
