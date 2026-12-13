import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { singleTableDataStatements } from "./singleTableDataStatements.js";

RuleTester.describe = describe;
RuleTester.it = it;
const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });
const migrationFile = "/repo/packages/engine/src/migrations/001_create_plans.ts";
const otherFile = "/repo/packages/engine/src/plans/read.ts";

ruleTester.run("single-table-data-statements", singleTableDataStatements, {
  invalid: [
    {
      code: `db.updateTable("plans").from("owners");`,
      errors: [{ messageId: "multiTableDataStatement" }],
      filename: migrationFile
    },
    {
      code: `db.deleteFrom("plans").using("owners");`,
      errors: [{ messageId: "multiTableDataStatement" }],
      filename: migrationFile
    },
    {
      code: `db.updateTable("plans").innerJoin("owners", "owners.id", "plans.owner_id");`,
      errors: [{ messageId: "multiTableDataStatement" }],
      filename: migrationFile
    },
    {
      code: `db.deleteFrom("plans").leftJoin("owners", "owners.id", "plans.owner_id");`,
      errors: [{ messageId: "multiTableDataStatement" }],
      filename: migrationFile
    },
    {
      code: `db.insertInto("plans").select((eb) => eb.selectFrom("owners").select("id"));`,
      errors: [{ messageId: "multiTableDataStatement" }],
      filename: migrationFile
    }
  ],
  valid: [
    {
      code: `db.selectFrom("plans").innerJoin("owners", "owners.id", "plans.owner_id").select("plans.id");`,
      filename: migrationFile
    },
    { code: `db.updateTable("plans").set({ name: "x" }).where("id", "=", id);`, filename: migrationFile },
    { code: `db.insertInto("plans").values(row);`, filename: migrationFile },
    { code: `db.updateTable("plans").from("owners");`, filename: otherFile }
  ]
});
