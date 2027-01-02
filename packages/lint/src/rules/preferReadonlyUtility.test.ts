import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferReadonlyUtility } from "./preferReadonlyUtility";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

const wrap = { messageId: "wrapReadonly" } as const;
const group = { messageId: "groupReadonly" } as const;
const redundant = { messageId: "redundantReadonly" } as const;

ruleTester.run("prefer-readonly-utility", preferReadonlyUtility, {
  invalid: [
    // Every field readonly.
    { code: `type Foo = { readonly a: string };`, errors: [wrap], output: `type Foo = Readonly<{ a: string }>;` },
    {
      code: `type Foo = { readonly a?: string; readonly "b-c": number; readonly 2: boolean };`,
      errors: [wrap],
      output: `type Foo = Readonly<{ a?: string; "b-c": number; 2: boolean }>;`
    },
    {
      code: `type Foo = {\n  /** Who. */\n  readonly a: string; // first\n  readonly b: {\n    c: number;\n  };\n};`,
      errors: [wrap],
      output: `type Foo = Readonly<{\n  /** Who. */\n  a: string; // first\n  b: {\n    c: number;\n  };\n}>;`
    },
    {
      code: `type Foo = { readonly [key: string]: number };`,
      errors: [wrap],
      output: `type Foo = Readonly<{ [key: string]: number }>;`
    },
    {
      code: `type Foo = { readonly [brand]: true; readonly a: string };`,
      errors: [wrap],
      output: `type Foo = Readonly<{ [brand]: true; a: string }>;`
    },
    { code: `type Foo = { readonly a: string }[];`, errors: [wrap], output: `type Foo = Readonly<{ a: string }>[];` },
    {
      code: `type Foo = { readonly a: { readonly b: string } };`,
      errors: [wrap, wrap],
      output: `type Foo = Readonly<{ a: Readonly<{ b: string }> }>;`,
      recursive: true
    },
    // Mixed.
    {
      code: `type Foo = { readonly a: string; b: number };`,
      errors: [group],
      output: `type Foo = Readonly<{ a: string }> & { b: number };`
    },
    {
      code: `type Foo = { a(): void; readonly b: number; (x: string): void; new (): Foo };`,
      errors: [group],
      output: `type Foo = Readonly<{ b: number }> & { a(): void; (x: string): void; new (): Foo };`
    },
    {
      code: `type Foo = {\n  // kept\n  readonly a: string;\n  b: number; // trailing\n};`,
      errors: [group],
      output: `type Foo = Readonly<{\n// kept\na: string;\n}> & {\nb: number; // trailing\n};`
    },
    {
      code: `type Foo = { readonly a: string, /* b */ b: number };`,
      errors: [group],
      output: `type Foo = Readonly<{ a: string }> & { /* b */ b: number };`
    },
    {
      code: `type Foo = { readonly a: string; b: number }[];`,
      errors: [group],
      output: `type Foo = (Readonly<{ a: string }> & { b: number })[];`
    },
    {
      code: `type Foo = ({ readonly a: string; b: number })[];`,
      errors: [group],
      output: `type Foo = (Readonly<{ a: string }> & { b: number })[];`
    },
    {
      code: `type Foo = keyof { readonly a: string; b: number };`,
      errors: [group],
      output: `type Foo = keyof (Readonly<{ a: string }> & { b: number });`
    },
    {
      code: `type Foo = { readonly a: string; b: number }["a"];`,
      errors: [group],
      output: `type Foo = (Readonly<{ a: string }> & { b: number })["a"];`
    },
    {
      code: `type Foo = [{ readonly a: string; b: number }?];`,
      errors: [group],
      output: `type Foo = [(Readonly<{ a: string }> & { b: number })?];`
    },
    {
      code: `type Foo = [...{ readonly a: string; b: number }[], ...{ readonly c: string; d: number }];`,
      errors: [group, group],
      output: `type Foo = [...(Readonly<{ a: string }> & { b: number })[], ...(Readonly<{ c: string }> & { d: number })];`
    },
    // Intersections.
    {
      code: `type Foo = Readonly<{ foo: boolean }> & { prop1: boolean; readonly prop2: number };`,
      errors: [group],
      output: `type Foo = Readonly<{ foo: boolean; prop2: number }> & { prop1: boolean };`
    },
    {
      code: `type Foo = Readonly<{ a: string }> & { readonly b: number };`,
      errors: [group],
      output: `type Foo = Readonly<{ a: string; b: number }>;`
    },
    {
      code: `type Foo = Base & { readonly a: string; b: number } & Readonly<Other>;`,
      errors: [group],
      output: `type Foo = Readonly<{ a: string }> & Base & { b: number } & Readonly<Other>;`
    },
    {
      code: `type Foo = Readonly<{ a: string }> & Base & Readonly<{ b: number }>;`,
      errors: [group],
      output: `type Foo = Readonly<{ a: string; b: number }> & Base;`
    },
    {
      code: `type Foo = { readonly a: string; c: 1 } & { readonly b: number; d: 2 };`,
      errors: [group],
      output: `type Foo = Readonly<{ a: string; b: number }> & { c: 1 } & { d: 2 };`
    },
    {
      code: `type Foo = (A | B) & { readonly a: string } & {};`,
      errors: [group],
      output: `type Foo = Readonly<{ a: string }> & (A | B) & {};`
    },
    {
      code: `type Foo = (A & { readonly a: string }) & { readonly b: string };`,
      errors: [group],
      output: `type Foo = Readonly<{ a: string; b: string }> & A;`
    },
    {
      code: `type Foo = (Base & { readonly a: string })[];`,
      errors: [group],
      output: `type Foo = (Readonly<{ a: string }> & Base)[];`
    },
    // Redundant inside Readonly<>.
    {
      code: `type Foo = Readonly<{ readonly a: string; b: number }>;`,
      errors: [redundant],
      output: `type Foo = Readonly<{ a: string; b: number }>;`
    },
    {
      code: `type Foo = Readonly<{ readonly a: string }> & { b: number };`,
      errors: [redundant],
      output: `type Foo = Readonly<{ a: string }> & { b: number };`
    },
    {
      code: `type Foo = Readonly<{ a: { readonly b: string } }>;`,
      errors: [wrap],
      output: `type Foo = Readonly<{ a: Readonly<{ b: string }> }>;`
    },
    // Reported without a fix.
    { code: `type Foo = { readonly [key: string]: number; b: number };`, errors: [group], output: null },
    { code: `type Foo = Readonly<{ a: 1 }> & { readonly [key: string]: number };`, errors: [group], output: null },
    { code: `type Foo = Readonly<{ a: string }> & { a: number; readonly b: number };`, errors: [group], output: null },
    { code: `type Foo = Readonly<{ a: string }> & { readonly a: "x" };`, errors: [group], output: null },
    { code: `type Foo = Readonly<{ a: string }> & Readonly<{ a: "x" }>;`, errors: [group], output: null },
    { code: `type Foo = { readonly a: string } & { a: "x" };`, errors: [group], output: null },
    { code: `type Foo = { readonly a: string; b: number;\n  /* dangling */\n};`, errors: [group], output: null },
    { code: `type Foo = Base /* between */ & { readonly a: string };`, errors: [group], output: null },
    // Computed literal keys are the same keys.
    { code: `type Foo = Readonly<{ a: string }> & { ["a"]: number; readonly b: 1 };`, errors: [group], output: null },
    { code: `type Foo = Readonly<{ 0: string }> & { [0]: number; readonly b: 1 };`, errors: [group], output: null },
    // The file's own `Readonly` is not the built-in one.
    ...[
      `type Readonly<Value> = Value; `,
      `interface Readonly<Value> {} `,
      `import type { Readonly } from "./types"; `,
      `const wrap = <Readonly>(value: Readonly) => value; `
    ].map((header) => ({
      code: `${header}type Foo = { readonly a: string; b: number };`,
      errors: [group],
      output: null
    })),
    {
      code: `type Foo = { readonly a: string }; type Readonly<Value> = Value;`,
      errors: [wrap],
      output: null
    }
  ],
  valid: [
    `type Readonly<Value> = Value; type Foo = Readonly<{ readonly a: string }>;`,
    `import type { Readonly } from "./types"; type Foo = Readonly<{ readonly a: string }> & { b: number };`,
    `import type { Readonly } from "./types"; type Foo = Readonly<{ a: string }> & Readonly<{ b: number }>;`,
    `type Foo = { a: string; b: number };`,
    `type Foo = {};`,
    `type Foo = Readonly<{ a: string }>;`,
    `type Foo = Readonly<{ a: string }> & { b: number };`,
    `type Foo = Base & Readonly<{ a: string }>;`,
    `type Foo = Readonly<Base> & Readonly<Other>;`,
    `type Foo = Readonly<{ a: string }> & {};`,
    `interface Foo { readonly a: string }`,
    `type Foo = { readonly [Key in Keys]: string };`,
    `type Foo = { readonly [brand]: true };`,
    `type Foo = Base & { readonly [brand]: true };`,
    `type Foo = { a: readonly string[]; b: readonly [string, number] };`,
    `type Foo = readonly string[];`,
    `const sum = (list: readonly number[]): readonly number[] => list;`,
    `class Foo { readonly a: readonly string[] = []; }`
  ]
});
