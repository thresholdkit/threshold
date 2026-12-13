import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { noUselessArrayCopy } from "./noUselessArrayCopy.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

ruleTester.run("no-useless-array-copy", noUselessArrayCopy, {
  invalid: [
    {
      code: `const stock = [{ qty: 4 }]; const counts = [...stock].map((item) => item.qty);`,
      errors: [{ data: { method: "map" }, messageId: "dropCopy" }],
      output: `const stock = [{ qty: 4 }]; const counts = stock.map((item) => item.qty);`
    },
    {
      code: `const names = Object.values(roster); const line = [...names].join(", ");`,
      errors: [{ data: { method: "join" }, messageId: "dropCopy" }],
      output: `const names = Object.values(roster); const line = names.join(", ");`
    },
    {
      code: `const alive = users.filter(Boolean); const head = [...alive].find((user) => user.admin);`,
      errors: [{ messageId: "dropCopy" }],
      output: `const alive = users.filter(Boolean); const head = alive.find((user) => user.admin);`
    },
    {
      code: `const parts = bin.pieces.slice().filter(Boolean);`,
      errors: [{ data: { method: "filter" }, messageId: "dropCopy" }],
      output: `const parts = bin.pieces.filter(Boolean);`
    }
  ],
  valid: [
    `const stock = [{ qty: 4 }]; const counts = stock.map((item) => item.qty);`,
    `const lookup = new Map(); const keys = [...lookup].map(([key]) => key);`,
    `const unique = new Set(); const labels = [...unique].map(String);`,
    `const sums = [...index.values()].map((bucket) => bucket.size);`,
    `const sums = [...bag.lines].map((line) => line.price);`,
    `const sums = [...lines].map((line) => line.price);`,
    `const ids = [9, 4]; const ordered = [...ids].sort();`,
    `const ids = [9, 4]; const doubled = [...ids, 7].map((value) => value * 2);`
  ]
});
