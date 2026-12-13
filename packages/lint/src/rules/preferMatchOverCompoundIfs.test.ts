import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferMatchOverCompoundIfs } from "./preferMatchOverCompoundIfs.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

ruleTester.run("compound if chains on one value", preferMatchOverCompoundIfs, {
  invalid: [
    {
      code: `
        const toBadge = ({ asset, link, isLocked }) => {
          if (asset.state === S.locked || isLocked) return { state: S.locked };
          if (asset.state === S.pending || link === null) return { state: S.pending };
          return { state: S.ready, href: link };
        };
      `,
      errors: [{ data: { subject: "asset.state" }, messageId: "compoundIfs" }]
    },
    {
      code: `
        const toRow = (item) => {
          if (!item || item.state !== S.live) return null;
          if (item.state === S.live && item.isCompact) return compact(item);
          return full(item);
        };
      `,
      errors: [{ data: { subject: "item.state" }, messageId: "compoundIfs" }]
    }
  ],
  valid: [
    `
      const shade = (cell) => {
        if (cell.tone === Tone.hot) return "r";
        if (cell.tone === Tone.cool) return "b";
        return "g";
      };
    `,
    `
      const gate = (door, forced) => {
        if (door.mode === M.open || forced) return "pass";
        return "stop";
      };
    `,
    `
      const cut = (left, right, flag) => {
        if (left.kind === K.a || flag) return 1;
        if (right.size === Z.b) return 2;
        return 3;
      };
    `,
    `
      const flow = (job, halted) => {
        if (job.phase === P.a || halted) return "x";
        if (job.phase === P.b) return "y";
        persist(job);
      };
    `
  ]
});
