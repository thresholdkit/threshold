import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferIsMatching } from "./preferIsMatching";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

ruleTester.run("prefer-is-matching", preferIsMatching, {
  invalid: [
    {
      code: `const read = (error) => error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : null;`,
      errors: [{ data: { key: "code", pattern: "P.string", subject: "error" }, messageId: "useIsMatching" }]
    },
    {
      code: `const ok = (value) => typeof value === "object" && "id" in value && typeof value.id === "number";`,
      errors: [{ data: { key: "id", pattern: "P.number", subject: "value" }, messageId: "useIsMatching" }]
    },
    {
      code: `const flag = (value) => "on" in value && typeof value.on === "boolean";`,
      errors: [{ data: { key: "on", pattern: "P.boolean", subject: "value" }, messageId: "useIsMatching" }]
    },
    {
      code: `const ok = (res) => "body" in res.payload && "string" === typeof res.payload.body;`,
      errors: [{ data: { key: "body", pattern: "P.string", subject: "res.payload" }, messageId: "useIsMatching" }]
    },
    {
      code: `const ok = (value) => "id" in value && typeof value["id"] === "number";`,
      errors: [{ data: { key: "id", pattern: "P.number", subject: "value" }, messageId: "useIsMatching" }]
    }
  ],
  valid: [
    `const has = (value) => "id" in value;`,
    `const negated = (value) => "id" in value && typeof value.id !== "string";`,
    `const object = (value) => "id" in value && typeof value.id === "object";`,
    `const num = (value) => typeof value.id === "number";`,
    `const other = (value) => "id" in value && typeof value.name === "string";`,
    `const split = (left, right) => "id" in left && typeof right.id === "number";`,
    `const either = (value) => "id" in value || typeof value.id === "number";`,
    `const dynamic = (value, key) => key in value && typeof value[key] === "number";`
  ]
});
