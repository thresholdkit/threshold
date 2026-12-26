import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferMatchOverSwitch } from "./preferMatchOverSwitch";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

ruleTester.run("switch statements", preferMatchOverSwitch, {
  invalid: [
    {
      code: `
        const toLabel = (status: "open" | "closed") => {
          switch (status) {
            case "open": return "Open";
            case "closed": return "Closed";
          }
        };
      `,
      errors: [{ messageId: "preferMatch" }]
    },
    {
      code: `
        const toLabel = (status: string) => {
          switch (status) {
            case "open": return "Open";
            default: return "Other";
          }
        };
      `,
      errors: [{ messageId: "preferMatch" }]
    }
  ],
  valid: [
    `
      const toLabel = (status: Status) =>
        match(status)
          .with(Status.open, () => "Open")
          .with(Status.closed, () => "Closed")
          .exhaustive();
    `,
    `
      const toLabel = (status: Status) => ({ [Status.open]: "Open", [Status.closed]: "Closed" })[status];
    `
  ]
});
