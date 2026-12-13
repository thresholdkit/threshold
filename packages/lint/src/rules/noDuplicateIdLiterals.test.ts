import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { noDuplicateIdLiterals } from "./noDuplicateIdLiterals.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

const ID_ONE = "5d0e8a13-7b4f-4c2e-9a61-c3f9b2e07d48";
const ID_TWO = "e92c4f06-1a8b-4d37-b5e0-7f6d3c8a2b91";

ruleTester.run("duplicate id literals", noDuplicateIdLiterals, {
  invalid: [
    {
      code: `export const mockDepartments = [{ id: "${ID_ONE}" }];
export const mockStops = [{ departmentId: "${ID_ONE}" }, { departmentId: "${ID_ONE}" }];`,
      errors: [
        { data: { id: ID_ONE, line: "1" }, messageId: "duplicate" },
        { data: { id: ID_ONE, line: "1" }, messageId: "duplicate" }
      ]
    }
  ],
  valid: [
    `const a = { id: "${ID_ONE}" }; const b = { id: "${ID_TWO}" };`,
    `const origin = "hub"; const target = "hub";`
  ]
});
