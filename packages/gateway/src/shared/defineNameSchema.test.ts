import { describe, expect, it } from "vite-plus/test";

import { defineNameSchema } from "./defineNameSchema";

const MAX_LENGTH = 8;
const name = defineNameSchema(MAX_LENGTH);

describe("defineNameSchema", () => {
  it.each(["a", "ab cd", "éditeur", "編集者", "a\u{1F600}", "a".repeat(MAX_LENGTH)])("accepts %j", (value) => {
    expect(name.safeParse(value).success).toBe(true);
  });

  it.each([
    "",
    "a".repeat(MAX_LENGTH + 1),
    " ",
    " a",
    "a ",
    "\u00A0a",
    "a\u3000",
    "a\u0000b",
    "a\nb",
    "a\tb",
    "a\u007Fb",
    "a\u200Bb",
    "a\u202Eb",
    "\uFEFFa",
    "a\uD800",
    "\uDC00a",
    "a\uDC00\uD800"
  ])("refuses %j", (value) => {
    expect(name.safeParse(value).success).toBe(false);
  });
});
