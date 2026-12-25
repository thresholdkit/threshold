import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import noInternalConstantsInTests from "./noInternalConstantsInTests";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

const testFile = "/repo/apps/server/src/features/orders/services/readOrder/readOrder.test.ts";
const invalidCases = [
  'import { A } from "@/constants/auth";',
  'import { A } from "../../constants/orders";',
  'import { A } from "./constants";',
  'import { A } from "@thresholdkit/migration-protocol/constants";',
  'import { type B, A } from "../constants/orders";'
];

tester.run("no-internal-constants-in-tests", noInternalConstantsInTests, {
  invalid: [
    ...invalidCases.map((code) => ({ code, errors: [{ messageId: "inlineLiteral" }], filename: testFile })),
    ...[
      "/repo/packages/node/src/harness.testUtils.ts",
      "/repo/apps/server/src/a.typetest.ts",
      "/repo/packages/node/src/migration/types/a.misuse.ts",
      "/repo/apps/server/src/a.testUtils.ts",
      "/repo/apps/server/src/a.benchmark.ts"
    ].map((filename) => ({ code: invalidCases[0] ?? "", errors: [{ messageId: "inlineLiteral" }], filename }))
  ],
  valid: [
    { code: 'import type { A } from "@/constants/auth";', filename: testFile },
    { code: 'import { type A } from "@/constants/auth";', filename: testFile },
    { code: 'import { A } from "./constantsHelper";', filename: testFile },
    {
      code: invalidCases[0] ?? "",
      filename: "/repo/apps/server/src/features/orders/services/readOrder/readOrder.ts"
    }
  ]
});
