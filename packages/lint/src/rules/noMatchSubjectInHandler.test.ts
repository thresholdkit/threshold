import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { noMatchSubjectInHandler } from "./noMatchSubjectInHandler.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

const withImport = (body: string): string => ['import { P, match } from "ts-pattern";', body].join("\n");

ruleTester.run("handler reads from the matched subject", noMatchSubjectInHandler, {
  invalid: [
    {
      code: withImport(`
        const preview = (parcel) =>
          match(parcel)
            .with({ leg: Leg.delivered }, () => <h2 title={parcel.title}>{parcel.meta.note}</h2>)
            .with({ leg: Leg.failed }, () => null)
            .exhaustive();
      `),
      errors: [
        { data: { field: "title", name: "parcel" }, messageId: "readFromHandler" },
        { data: { field: "meta", name: "parcel" }, messageId: "readFromHandler" }
      ],
      output: withImport(`
        const preview = (parcel) =>
          match(parcel)
            .with({ leg: Leg.delivered }, ({ title, meta }) => <h2 title={title}>{meta.note}</h2>)
            .with({ leg: Leg.failed }, () => null)
            .exhaustive();
      `)
    },
    {
      code: withImport(`
        const Receipt = ({ bill }) =>
          match(bill)
            .with({ leg: Leg.settled }, ({ paidAt }) => <Paid when={paidAt} by={bill.payer} bill={bill} />)
            .exhaustive();
      `),
      errors: [{ data: { field: "payer", name: "bill" }, messageId: "readFromHandler" }],
      output: withImport(`
        const Receipt = ({ bill }) =>
          match(bill)
            .with({ leg: Leg.settled }, ({ paidAt, payer }) => <Paid when={paidAt} by={payer} bill={bill} />)
            .exhaustive();
      `)
    },
    {
      code: withImport(`
        const label = (order) =>
          match(order.stage)
            .with(Stage.packing, () => i18n.packing(order.items, order.weight))
            .with(Stage.lost, () => i18n.lost)
            .exhaustive();
      `),
      errors: [
        { data: { name: "order" }, messageId: "matchWholeObject" },
        { data: { name: "order" }, messageId: "matchWholeObject" }
      ],
      output: withImport(`
        const label = (order) =>
          match(order)
            .with({ stage: Stage.packing }, ({ items, weight }) => i18n.packing(items, weight))
            .with({ stage: Stage.lost }, () => i18n.lost)
            .exhaustive();
      `)
    },
    {
      code: withImport(`
        const view = (crate, tag) =>
          match(crate)
            .with({ leg: Leg.settled }, () => tag + crate.tag)
            .exhaustive();
      `),
      errors: [{ data: { field: "tag", name: "crate" }, messageId: "readFromHandler" }],
      output: null
    },
    {
      code: withImport(`
        const view = (crate) =>
          match(crate)
            .with({ leg: Leg.settled, endedAt: P.select() }, (when) => render(when, crate.locale))
            .exhaustive();
      `),
      errors: [{ data: { field: "locale", name: "crate" }, messageId: "readFromHandler" }],
      output: null
    },
    {
      code: withImport(`
        const label = (crate) =>
          match(crate.stage as StageKind)
            .with(Stage.lost, () => crate.explain())
            .with(Stage.settled, (stage) => stage)
            .exhaustive();
      `),
      errors: [{ data: { name: "crate" }, messageId: "matchWholeObject" }],
      output: null
    },
    {
      code: withImport(`
        const advance = (vault, event) =>
          match([vault, event] as const)
            .with([{ leg: Leg.waiting }, { type: Event.refresh }], () => {
              const ids = event.items.map((item) => item.id);
              return { ...vault, leg: Leg.busy, ids };
            })
            .otherwise(() => null);
      `),
      errors: [
        { data: { name: "event" }, messageId: "matchWholeObject" },
        { data: { name: "vault" }, messageId: "matchWholeObject" }
      ],
      output: null
    }
  ],
  valid: [
    withImport(`
      const when = (crate) =>
        match(crate)
          .with({ leg: Leg.settled }, ({ endedAt }) => endedAt)
          .with({ leg: Leg.waiting }, () => null)
          .exhaustive();
    `),
    withImport(`
      const Tag = ({ crate }) =>
        match(crate)
          .with({ leg: Leg.settled }, () => <CrateTimer crate={crate} />)
          .with({ leg: Leg.waiting }, () => null)
          .exhaustive();
    `),
    withImport(`
      const endTime = (crate) =>
        match(crate)
          .with({ leg: Leg.settled }, (crate) => crate.endedAt)
          .exhaustive();
    `),
    withImport(`
      const pickBin = ({ bin, label }) =>
        match(bin)
          .with(Bin.custom, () => readBin(label))
          .exhaustive();
    `),
    withImport(`
      const advance = (vault, event) =>
        match([vault, event] as const)
          .with([{ leg: Leg.waiting }, { type: Event.refresh }], () => ({ leg: Leg.busy }))
          .otherwise(() => vault.ids);
    `),
    withImport(`
      const cap = (limit) =>
        match(limit).with(P.when((value) => value > limit.cap), (value) => value * 3).otherwise(() => 0);
    `)
  ]
});
