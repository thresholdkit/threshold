import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { requireModuleFolder } from "./structureRules.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });
const srcRoot = "/work/src";
const body = "export const total = 2;";

ruleTester.run("require-module-folder", requireModuleFolder, {
  invalid: [
    {
      code: body,
      errors: [{ data: { file: "useTicker.ts", folder: "hooks", name: "useTicker" }, messageId: "loose" }],
      filename: `${srcRoot}/common/hooks/useTicker.ts`
    },
    {
      code: body,
      errors: [{ messageId: "loose" }],
      filename: `${srcRoot}/features/ledger/hooks/useTotals.test.tsx`
    },
    {
      code: body,
      errors: [{ messageId: "loose" }],
      filename: `${srcRoot}/common/components/Badge.tsx`
    },
    {
      code: body,
      errors: [{ data: { file: "formatLabel.ts", module: "useTicker" }, messageId: "stray" }],
      filename: `${srcRoot}/common/hooks/useTicker/formatLabel.ts`
    },
    {
      code: body,
      errors: [{ data: { dir: "fixtures", file: "readings.ts", module: "meter" }, messageId: "strayDir" }],
      filename: `${srcRoot}/common/components/meter/fixtures/readings.ts`
    },
    {
      code: body,
      errors: [
        { data: { folder: "components", module: "GaugeDial", suggested: "gaugeDial" }, messageId: "moduleCase" }
      ],
      filename: `${srcRoot}/common/components/GaugeDial/GaugeDial.tsx`
    },
    {
      code: body,
      errors: [{ data: { file: "Chip.tsx", folder: "components", name: "chip" }, messageId: "loose" }],
      filename: `${srcRoot}/common/components/Chip.tsx`
    }
  ],
  valid: [
    { code: body, filename: `${srcRoot}/common/utils/formatLabel/formatLabel.ts` },
    { code: body, filename: `${srcRoot}/common/utils/formatLabel.ts` },
    { code: body, filename: `${srcRoot}/common/utils/formatLabel/formatLabel.test.ts` },
    { code: body, filename: `${srcRoot}/common/components/index.ts` },
    { code: body, filename: `${srcRoot}/common/constants/i18n.ts` },
    { code: body, filename: `${srcRoot}/common/components/meter/Meter.tsx` },
    { code: body, filename: `${srcRoot}/common/hooks/useTicker/useTicker.test.tsx` },
    { code: body, filename: `${srcRoot}/common/hooks/useTicker/utils/timer/timer.worker.ts` },
    { code: body, filename: `${srcRoot}/common/hooks/useTicker/constants/i18n.ts` },
    { code: body, filename: "/work/src/vendor/forms/field.tsx" }
  ]
});
