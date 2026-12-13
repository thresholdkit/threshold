import { fileURLToPath } from "node:url";
import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { noDeepRelativeImports } from "./noDeepRelativeImports.js";

RuleTester.describe = describe;
RuleTester.it = it;
const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

// The alias lookup reads the nearest tsconfig.json on disk, so the alias cases point into this fixture project.
const aliasProject = fileURLToPath(new URL("fixtures/aliasProject/", import.meta.url));
const nestedFile = `${aliasProject}src/features/shipping/components/manifestTable/components/rowActions/RowActions.tsx`;

ruleTester.run("no-deep-relative-imports", noDeepRelativeImports, {
  invalid: [
    {
      code: `import { shippingI18n } from "../../../../constants/i18n";`,
      errors: [
        {
          data: { alias: "@/features/shipping/constants/i18n", levels: "4" },
          messageId: "useAlias"
        }
      ],
      filename: nestedFile,
      output: `import { shippingI18n } from "@/features/shipping/constants/i18n";`
    },
    {
      code: `import type { Weight } from "../../../../../../common/types/weight";`,
      errors: [{ messageId: "useAlias" }],
      filename: nestedFile,
      output: `import type { Weight } from "@/common/types/weight";`
    },
    {
      code: `import { parseDate } from "../../../../../packages/shared-utilities/src";`,
      errors: [{ data: { levels: "5" }, messageId: "crossPackage" }],
      filename: `${aliasProject}src/common/dates/clock.ts`,
      output: null
    }
  ],
  valid: [
    { code: `import { joinLabel } from "../../labels";`, filename: nestedFile },
    { code: `import { shippingI18n } from "@/features/shipping/constants/i18n";`, filename: nestedFile },
    {
      code: `import manifest from "../../../../../package.json" with { type: "json" };`,
      filename: `${aliasProject}src/features/backups/services/archive/archive.ts`
    }
  ]
});
