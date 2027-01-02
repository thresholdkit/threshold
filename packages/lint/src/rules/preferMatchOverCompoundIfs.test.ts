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
    },
    {
      code: `
        const grantTypes = { boolean: "boolean", number: "number", options: "options" } as const;
        const toSpec = (spec) => {
          if (spec.type === grantTypes.boolean) { return { type: spec.type }; }
          if (spec.type === grantTypes.number) { return { max: spec.max, type: spec.type }; }
          return { options: spec.options.toSorted(), type: spec.type };
        };
      `,
      errors: [{ data: { subject: "spec.type" }, messageId: "constantMemberChain" }]
    },
    {
      code: `
        import { policies } from "./policies";
        const toSteps = (row) => {
          if (row.policy === policies.onStart) return 1;
          if (row.policy === policies.setupOnly) return 2;
          return 3;
        };
      `,
      errors: [{ data: { subject: "row.policy" }, messageId: "constantMemberChain" }]
    },
    {
      code: `
        const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
        const toKind = (row) => {
          if (policies.onStart === row.kind) return 1;
          if (row.kind === policies.setupOnly) return 2;
          return 3;
        };
      `,
      errors: [{ data: { subject: "row.kind" }, messageId: "constantMemberChain" }]
    },
    {
      code: `
        import { policies } from "./policies";
        const toSteps = (row) => {
          if (row.policy === policies.onStart) { throw new Error("start"); }
          if (row.policy === policies.setupOnly) throw new Error("setup");
          return 3;
        };
      `,
      errors: [{ data: { subject: "row.policy" }, messageId: "constantMemberChain" }]
    },
    {
      code: `
        const compare = ({ found, expected }) => {
          if (found.type !== expected.type) { throw changed("type"); }
          if ("valueType" in found && "valueType" in expected && found.valueType !== expected.valueType) {
            throw changed("values");
          }
          if ("options" in found && "options" in expected) {
            const lost = lostOptions({ expected, found });
            if (lost.length > 0) { throw changed(lost); }
          }
          return found;
        };
      `,
      errors: [{ data: { subject: "found" }, messageId: "shapeChain" }]
    },
    {
      code: `
        const toLabel = (shape) => {
          if ("radius" in shape) return "circle";
          if (!("width" in shape)) return "point";
          return "box";
        };
      `,
      errors: [{ data: { subject: "shape" }, messageId: "shapeChain" }]
    }
  ],
  valid: [
    `
      const toLabel = (shape) => {
        if ("radius" in shape) return "circle";
        return "box";
      };
    `,
    `
      const both = (left, right) => {
        if ("radius" in left) return 1;
        if ("radius" in right) return 2;
        return 3;
      };
    `,
    `
      const known = (table, first, second) => {
        if (first in table) return 1;
        if (second in table) return 2;
        return 3;
      };
    `,
    `
      import { policies } from "./policies";
      const toSteps = (row) => {
        if (row.policy === policies.onStart) throw new Error("start");
        return 3;
      };
    `,
    `
      const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
      const toKind = (row) => {
        if (row.kind === policies.onStart) return 1;
        return 2;
      };
    `,
    `
      const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
      const toKind = (row, other) => {
        if (row.kind === policies.onStart) return 1;
        if (other.kind === policies.setupOnly) return 2;
        return 3;
      };
    `,
    `
      const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
      const toKind = (row) => {
        if (row.kind === policies.onStart) return 1;
        if (row.kind === policies.setupOnly) return 2;
        persist(row);
      };
    `,
    `
      const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
      const toKind = (row) => {
        if (row.kind === policies.onStart) return 1;
        if (row.kind === policies.setupOnly) return 2;
        return row.kind satisfies never;
      };
    `,
    `
      const policies = { onStart: "onStart", setupOnly: "setupOnly" } as const;
      const toKind = (row) => {
        if (row.kind !== policies.onStart) return 1;
        if (row.kind !== policies.setupOnly) return 2;
        return 3;
      };
    `,
    `
      const toKind = (row) => {
        if (row.kind === null) return 1;
        if (row.kind === undefined) return 2;
        return 3;
      };
    `,
    `
      const toKind = (row) => {
        if (row.kind === "onStart") return 1;
        if (row.kind === "setupOnly") return 2;
        return 3;
      };
    `,
    `
      const toKind = (row, wanted, other) => {
        if (row.kind === wanted) return 1;
        if (row.kind === other) return 2;
        return 3;
      };
    `,
    `
      const limits = { max: 3, min: 1 };
      const fits = (item) => {
        if (item.size === limits.max) return 1;
        if (item.size === limits.min) return 2;
        return 3;
      };
    `,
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
