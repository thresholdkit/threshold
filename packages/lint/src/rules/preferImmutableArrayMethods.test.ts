import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferImmutableArrayMethods } from "./preferImmutableArrayMethods.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

ruleTester.run("prefer-immutable-array-methods", preferImmutableArrayMethods, {
  invalid: [
    {
      code: `const sorted = [...grades].sort((first, second) => first - second);`,
      errors: [{ data: { replacement: "toSorted" }, messageId: "dropCopy" }],
      output: `const sorted = grades.toSorted((first, second) => first - second);`
    },
    {
      code: `const latestFirst = cart.steps.slice().reverse();`,
      errors: [{ data: { replacement: "toReversed" }, messageId: "dropCopy" }],
      output: `const latestFirst = cart.steps.toReversed();`
    },
    {
      code: `const labels = [...(await loadLabels())].sort();`,
      errors: [{ messageId: "dropCopy" }],
      output: `const labels = (await loadLabels()).toSorted();`
    },
    {
      code: `playlist.sort();`,
      errors: [{ data: { method: "sort", replacement: "toSorted" }, messageId: "inPlace" }],
      output: null
    },
    {
      code: `const turned = deck.reverse();`,
      errors: [{ data: { method: "reverse", replacement: "toReversed" }, messageId: "inPlace" }],
      output: null
    }
  ],
  valid: [
    `const sorted = grades.toSorted();`,
    `const turned = deck.toReversed();`,
    `gadget.sort; panel.sortBy(field);`,
    `const label = total.toString(); const raw = total.valueOf();`
  ]
});
