import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import noReexport from "./noReexport.js";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

const appFile = "/repo/apps/server/src/features/orders/index.ts";

tester.run("no-reexport", noReexport, {
  invalid: [
    { code: 'export * from "./orders";', errors: [{ messageId: "noReexport" }], filename: appFile },
    { code: 'export { a, b } from "./orders";', errors: [{ messageId: "noReexport" }], filename: appFile },
    { code: 'export type { A } from "./orders";', errors: [{ messageId: "noReexport" }], filename: appFile }
  ],
  valid: [
    { code: "export const a = 1;", filename: appFile },
    { code: 'import { a } from "./orders"; export { a as b };', filename: appFile },
    { code: 'export * from "./entry";', filename: "/repo/packages/shared-utilities/src/index.ts" }
  ]
});
