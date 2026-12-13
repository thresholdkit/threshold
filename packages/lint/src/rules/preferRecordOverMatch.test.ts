import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferRecordOverMatch } from "./preferRecordOverMatch.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

const tsPattern = (body: string): string => ['import { P, match } from "ts-pattern";', body].join("\n");

ruleTester.run("prefer-record-over-match", preferRecordOverMatch, {
  invalid: [
    {
      code: tsPattern(`
        const swatch = match(size)
          .with(Size.small, () => "lime")
          .with(Size.medium, () => "teal")
          .with(Size.large, () => "navy")
          .exhaustive();
      `),
      errors: [{ messageId: "preferRecord" }],
      output: tsPattern(`
        const swatch = ({ [Size.small]: "lime", [Size.medium]: "teal", [Size.large]: "navy" })[size];
      `)
    },
    {
      code: tsPattern(`
        export const glyphFor = (kind) =>
          match(kind)
            .returnType()
            .with(Kind.doc, () => icons.doc)
            .with("csv", () => icons.grid)
            .with(P.union(Kind.png, Kind.jpg), () => icons.photo)
            .exhaustive();
      `),
      errors: [{ messageId: "preferRecord" }],
      output: tsPattern(`
        export const glyphFor = (kind) =>
          ({ [Kind.doc]: icons.doc, "csv": icons.grid, [Kind.png]: icons.photo, [Kind.jpg]: icons.photo })[kind];
      `)
    },
    {
      code: `
        import { match as dispatch } from "ts-pattern";
        dispatch(rank)
          .with(0, () => \`none\`)
          .with(4, () => 8)
          .with(7, () => null)
          .exhaustive();
      `,
      errors: [{ messageId: "preferRecord" }],
      output: `
        import { match as dispatch } from "ts-pattern";
        ({ 0: \`none\`, 4: 8, 7: null })[rank];
      `
    },
    {
      code: tsPattern(`
        match(plan)
          .with(Plan.basic, () => 0)
          .with(P.union(Plan.basic, Plan.plus), () => 1)
          .exhaustive();
      `),
      errors: [{ messageId: "preferRecord" }],
      output: null
    }
  ],
  valid: [
    tsPattern(`
      match(plan)
        .with(Plan.basic, () => labels.basic)
        .with(Plan.plus, () => lookup(account))
        .exhaustive();
    `),
    tsPattern(`
      match(bill)
        .with(Bill.settled, ({ settledOn }) => settledOn)
        .with(Bill.unpaid, () => null)
        .exhaustive();
    `),
    tsPattern(`
      match(project)
        .with({ stage: Stage.plan }, () => "sky")
        .with({ stage: Stage.ship }, () => "lime")
        .exhaustive();
    `),
    tsPattern(`
      match([stage, hasItems] as const)
        .with([Stage.ship, P._], () => Mode.go)
        .with([Stage.plan, true], () => Mode.tune)
        .exhaustive();
    `),
    tsPattern(`
      const pill = match(enabled)
        .with(false, () => "dim")
        .with(true, () => "lit")
        .exhaustive();
    `),
    tsPattern(`
      const badge = match(kind)
        .with(Kind.doc, () => <DocBadge />)
        .with(Kind.img, () => <ImgBadge />)
        .exhaustive();
    `),
    tsPattern(`
      match(ext)
        .with("md", () => "note")
        .with("ts", () => "source")
        .otherwise(() => "other");
    `),
    tsPattern(`
      match(grade)
        .with(P.when((g) => g >= 90), () => "a")
        .with(P.when((g) => g < 90), () => "b")
        .exhaustive();
    `),
    tsPattern(`match(plan).with(Plan.basic, () => "basic").exhaustive();`),
    tsPattern(`
      match(job.phase)
        .with(Phase.done, () => job.doneOn)
        .with(Phase.todo, () => job.queuedOn)
        .exhaustive();
    `),
    `
      import { match } from "./matcher";
      match(plan).with(Plan.basic, () => 1).with(Plan.plus, () => 2).exhaustive();
    `
  ]
});
