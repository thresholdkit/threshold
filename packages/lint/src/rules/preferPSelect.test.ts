import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferPSelect } from "./preferPSelect.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

const wrap = (body: string): string => ['import { P, match } from "ts-pattern";', body].join("\n");

ruleTester.run("prefer-p-select: direct fields", preferPSelect, {
  invalid: [
    {
      code: wrap(
        `const fee = match(bill).with({ tier: "gold", amount: P.number }, ({ amount }) => charge(amount + 1)).otherwise(zero);`
      ),
      errors: [{ data: { field: "amount" }, messageId: "useSelect" }]
    },
    {
      code: wrap(`const label = match(ticket).with({ open: false }, ({ note }) => note.trim()).exhaustive();`),
      errors: [{ data: { field: "note" }, messageId: "useSelect" }]
    },
    {
      code: wrap(
        `match(hop).with({ from: P.nonNullable, to: P.nonNullable }, ({ from: { city: origin }, to: { city: dest } }) => ship(origin, dest)).otherwise(skip);`
      ),
      errors: [{ data: { path: "from.city" }, messageId: "useNestedSelect" }]
    }
  ],
  valid: [
    wrap(`match(ticket).with({ open: false, note: P.select() }, (note) => note).otherwise(skip);`),
    wrap(`match(ticket).with({ open: false, note: P.select("note") }, ({ note }) => note).otherwise(skip);`),
    wrap(`match(ticket).with({ open: false }, ({ note, owner }) => send(note, owner)).otherwise(skip);`),
    wrap(
      `match(hop).with({ from: { city: P.select("origin") }, to: { city: P.select("dest") } }, ({ origin, dest }) => ship(origin, dest)).otherwise(skip);`
    ),
    wrap(`match(ticket).with({ open: false }, (value) => keep(value)).otherwise(skip);`),
    wrap(`match(ticket).with({ open: false }, () => 0).otherwise(skip);`),
    `registry.with({ open: false }, ({ note }) => note);`
  ]
});

const reportsSelect = (body: string) => ({
  code: wrap(body),
  errors: [{ messageId: "useSelect" as const }]
});
const reportsNested = (body: string) => ({
  code: wrap(body),
  errors: [{ messageId: "useNestedSelect" as const }]
});

ruleTester.run("prefer-p-select: handler forms", preferPSelect, {
  invalid: [
    reportsSelect(`match<Grid>(board).with({ cols: 4 }, function ({ span }) { return width(span); }).otherwise(skip);`),
    reportsSelect(`match(board).with({ cols: 4 }, ({ span }: Column) => width(span)).otherwise(skip);`),
    reportsSelect(`match(board).with({ cols: 4 }, ({ span = 1 }) => width(span)).otherwise(skip);`),
    reportsSelect(`match(board).with({ cols: 4 }, ({ span: extent }) => width(extent)).otherwise(skip);`),
    reportsSelect(`match(board).with({ cols: 4 }, ({ rows: [head, ...tail] }) => stack(head, tail)).otherwise(skip);`),
    reportsSelect(`match(board).when(isRound, () => 0).with({ cols: 4 }, ({ span }) => width(span)).otherwise(skip);`),
    reportsSelect(
      `const Chip = () => <p>{match(board).with({ cols: 4 }, ({ span }) => <b>{span}</b>).exhaustive()}</p>;`
    ),
    reportsSelect(`match(board).with({ cols: 4 }, ({ span }) => { return width(span); }).otherwise(skip);`),
    {
      code: `import { match as select } from "ts-pattern"; select(board).with({ cols: 4 }, ({ span }) => width(span)).otherwise(skip);`,
      errors: [{ messageId: "useSelect" as const }]
    },
    reportsNested(
      `match(board).with({ cols: 4 }, ({ title, frame: { cells: { total } } }) => draw(title, total)).otherwise(skip);`
    ),
    reportsSelect(`match(board).with({}, ({ span }) => width(span)).otherwise(skip);`)
  ],
  valid: [
    wrap(`match(board).with({ cols: 4 }, ({ span, rows }) => grid(span, rows)).otherwise(skip);`),
    wrap(`match(board).with({ cols: 4 }, drawGrid).otherwise(skip);`),
    wrap(`match(board).with(P.union({ cols: 4 }, { cols: 6 }), ({ span }) => width(span)).otherwise(skip);`),
    wrap(`match(board).with({ cols: 4 }, { cols: 6 }, ({ span }) => width(span)).otherwise(skip);`),
    wrap(`match(board).with([1, 2], ([span]) => width(span)).otherwise(skip);`),
    wrap(`match(board).with({ cols: 4 }, ({ ...rest }) => width(rest)).otherwise(skip);`),
    wrap(`match(board).with({ cols: 4 }, ({ span }, extra) => width(span, extra)).otherwise(skip);`),
    wrap(`match(board).with({ cols: 4, label: P.select() }, ({ span }) => width(span)).otherwise(skip);`),
    wrap(`match(board).with({ cols: P.union(P.select(), 6) }, ({ span }) => width(span)).otherwise(skip);`),
    `import { P } from "ts-pattern"; shelves.with({ cols: 4 }, ({ span }) => span);`
  ]
});
