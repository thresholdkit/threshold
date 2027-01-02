import { describe, expect, it } from "vite-plus/test";

import { defineRendered } from "./defineRendered";
import { printLayout } from "./printLayout";

const word = defineRendered({ text: (value: string) => value });
const words = defineRendered({ items: word });
const record = defineRendered({ entries: word });

// The longest text that still fits on the line: as the item of a list, of a member of a record, and of a named list.
const LIST_ITEM_LENGTH = 117;
const ENTRY_LENGTH = 112;
const NAMED_ITEM_LENGTH = 112;

const textOf = (length: number) => "x".repeat(length);

describe("defineRendered", () => {
  it("composes nested definitions", () => {
    const shelf = defineRendered({ fields: { books: defineRendered({ entries: words }), name: word } });

    expect(printLayout(shelf({ books: { fiction: ["emma", "dune"] }, name: "hall" }))).toMatchInlineSnapshot(
      `"{ books: { fiction: [emma, dune] }, name: hall }"`
    );
  });

  it("breaks a list only when its line reaches 120 columns", () => {
    const fitting = words([textOf(LIST_ITEM_LENGTH)]);
    expect(printLayout(fitting)).toMatchInlineSnapshot(
      `"[xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx]"`
    );
    const tooWide = words([textOf(LIST_ITEM_LENGTH + 1)]);
    expect(printLayout(tooWide)).toMatchInlineSnapshot(`
      "[
        xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
      ]"
    `);
  });

  it("breaks an object only when its line reaches 120 columns", () => {
    const fitting = record({ a: textOf(ENTRY_LENGTH) });
    expect(printLayout(fitting)).toMatchInlineSnapshot(
      `"{ a: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx }"`
    );
    const tooWide = record({ a: textOf(ENTRY_LENGTH + 1) });
    expect(printLayout(tooWide)).toMatchInlineSnapshot(`
      "{
        a: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
      }"
    `);
  });

  it("counts the indent and the name of a member in its width", () => {
    const named = defineRendered({ fields: { a: words }, isExpanded: true });

    const fitting = named({ a: [textOf(NAMED_ITEM_LENGTH)] });
    expect(printLayout(fitting)).toMatchInlineSnapshot(`
      "{
        a: [xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx]
      }"
    `);
    const tooWide = named({ a: [textOf(NAMED_ITEM_LENGTH + 1)] });
    expect(printLayout(tooWide)).toMatchInlineSnapshot(`
      "{
        a: [
          xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
        ]
      }"
    `);
  });

  it("expands every layout around an expanded member", () => {
    const inner = defineRendered({ fields: { a: word }, isExpanded: true });

    expect(printLayout(defineRendered({ items: inner })([{ a: "1" }]))).toMatchInlineSnapshot(`
      "[
        {
          a: 1
        }
      ]"
    `);
  });

  it("renders an empty list and an empty record, expanded or not", () => {
    const empty = defineRendered({
      fields: { list: words, record: defineRendered({ entries: word, isExpanded: true }) }
    });

    expect(printLayout(empty({ list: [], record: {} }))).toMatchInlineSnapshot(`"{ list: [], record: {} }"`);
  });

  it("sorts the keys of a record by code unit and quotes those that are not names", () => {
    const value = { B: "4", ["__proto__"]: "2", a: "3", "a-b": "1" };

    expect(printLayout(record(value))).toMatchInlineSnapshot(`"{ B: 4, ["__proto__"]: 2, a: 3, "a-b": 1 }"`);
  });
});
