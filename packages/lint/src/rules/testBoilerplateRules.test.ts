import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { noRepeatedTestSetup } from "./testBoilerplateRules.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

ruleTester.run("no-repeated-test-setup", noRepeatedTestSetup, {
  invalid: [
    {
      code: `test("books a seat", async () => {
  render(<Seating />);
  await user.click(screen.getByText("Reserve"));
  await user.type(screen.getByLabelText("Seat"), "B4");
  expect(price).toBe(12);
});
test("cancels a seat", async () => {
  render(<Seating />);
  await user.click(screen.getByText("Reserve"));
  await user.type(screen.getByLabelText("Seat"), "C1");
  await user.click(screen.getByText("Release"));
  expect(price).toBe(0);
});`,
      errors: [{ data: { count: "3", line: "1" }, messageId: "repeated" }]
    }
  ],
  valid: [
    `test("lists", async () => { render(<Menu />); await user.click(tab); expect(rows).toBe(1); });
     test("hovers", async () => { render(<Gallery />); await user.hover(tab); expect(rows).toBe(2); });`,
    `test("shows", async () => { render(<Menu />); await user.click(tab); expect(rows).toBe(1); });
     test("hides", async () => { render(<Menu />); await user.click(tab); expect(rows).toBe(2); });`,
    `test("x", () => { expect(width).toBe(3); expect(height).toBe(3); expect(depth).toBe(3); });
     test("y", () => { expect(width).toBe(4); expect(height).toBe(4); expect(depth).toBe(4); });`
  ]
});
