import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { noSelectAll } from "./noSelectAll.js";

RuleTester.describe = describe;
RuleTester.it = it;
const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

ruleTester.run("no-select-all", noSelectAll, {
  invalid: [
    {
      code: `db.selectFrom("plans").selectAll();`,
      errors: [{ messageId: "explicitColumns" }]
    },
    {
      code: `db.updateTable("plans").set(values).returningAll();`,
      errors: [{ messageId: "explicitColumns" }]
    }
  ],
  valid: [{ code: `db.selectFrom("plans").select(["id", "name"]);` }, { code: `const selectAll = 1;` }]
});
