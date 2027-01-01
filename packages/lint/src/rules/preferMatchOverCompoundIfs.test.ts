import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferMatchOverCompoundIfs } from "./preferMatchOverCompoundIfs";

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
    },
    {
      code: `
        const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
        const toSteps = ({ file, name, policy }) => {
          if (name !== undefined) { return [\`from \${name}\`]; }
          return policy === policies.onStart ? [\`in \${file}\`] : [];
        };
      `,
      errors: [{ data: { value: "policies.onStart" }, messageId: "absorbedMembers" }]
    },
    {
      code: `
        import { policies } from "./policies";
        const toSteps = ({ name, policy }) => {
          if (!name) return [];
          return policy === policies.onStart ? [1] : [2];
        };
      `,
      errors: [{ data: { value: "policies.onStart" }, messageId: "absorbedMembers" }]
    },
    {
      code: `
        const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
        const toKind = (row) => {
          if (!row) return null;
          return policies.setupOnly !== row.kind ? 1 : 2;
        };
      `,
      errors: [{ data: { value: "policies.setupOnly" }, messageId: "absorbedMembers" }]
    },
    {
      code: `
        const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
        const toKind = (row) => {
          if (!row) return null;
          return row.kind === policies.onStart && !row.hidden ? 1 : 2;
        };
      `,
      errors: [{ data: { value: "policies.onStart" }, messageId: "absorbedMembers" }]
    },
    {
      code: `
        const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
        const toKind = (row) => {
          if (!row) return null;
          if (row.hidden) return 0;
          return row.kind === policies.onStart || row.kind === policies.setupOnly ? 1 : 2;
        };
      `,
      errors: [{ data: { value: "policies.onStart" }, messageId: "absorbedMembers" }]
    },
    {
      code: `
        const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
        const toKind = (row) => {
          if (row.kind === policies.onStart || row.hidden) return 1;
          if (row.kind === policies.setupOnly || row.hidden) return 2;
          return row.kind === policies.onStart ? 3 : 4;
        };
      `,
      errors: [{ data: { subject: "row.kind" }, messageId: "compoundIfs" }]
    },
    {
      code: `
        const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const satisfies Record<string, string>;
        const toKind = (row) => {
          if (!row) return null;
          return row.kind === policies.onStart ? 1 : 2;
        };
      `,
      errors: [{ data: { value: "policies.onStart" }, messageId: "absorbedMembers" }]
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
    `,
    `
      const pick = (a, b) => {
        if (!a) return 0;
        return a.id === b.id ? 1 : 2;
      };
    `,
    `
      const same = (state) => {
        if (!state) return 0;
        const other = { count: 1 };
        return state.count === other.count ? 1 : 2;
      };
    `,
    `
      const view = (state) => {
        const other = { count: 1 } as const;
        if (!state) return 0;
        return state.count === other.count ? 1 : 2;
      };
    `,
    `
      const label = "ready" as const;
      const fits = (item) => {
        if (!item) return 0;
        return item.size === label.length ? 1 : 2;
      };
    `,
    `
      const limits = { max: 3 } satisfies Record<string, number>;
      const fits = (item) => {
        if (!item) return 0;
        return item.size === limits.max ? 1 : 2;
      };
    `,
    `
      const limits = { max: 3 };
      const fits = (item) => {
        if (!item) return 0;
        return item.size === limits.max ? 1 : 2;
      };
    `,
    `
      const tier = (row) => {
        if (!row) return 0;
        return row.level === 3 ? 1 : 2;
      };
    `,
    `
      const isEmpty = (list) => {
        if (!list) return 0;
        return list.length === 0 ? 1 : 2;
      };
    `,
    `
      const owned = (row) => {
        if (!row) return 0;
        return row.owner === null ? 1 : 2;
      };
    `,
    `
      const named = (name) => {
        if (!name) return 0;
        return name === undefined ? 1 : 2;
      };
    `,
    `
      const flagged = (row, flag) => {
        if (!row) return 0;
        return flag ? 1 : 2;
      };
    `,
    `
      const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
      const pick = (policy) => {
        return policy === policies.onStart ? 1 : 2;
      };
    `,
    `
      const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
      const kindIs = (row) => {
        if (!row) return 0;
        return row.kind === policies.onStart;
      };
    `
  ]
});
