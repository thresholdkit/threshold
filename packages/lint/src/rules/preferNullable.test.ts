import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferNullable } from "./preferNullable";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "ts" } } });

const IMPORT = `import type { Nullable } from "@thresholdkit/utilities";`;

ruleTester.run("prefer-nullable", preferNullable, {
  invalid: [
    {
      code: `${IMPORT}\ntype First<T> = T extends [(infer U extends string) | number | null] ? U : never;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\ntype First<T> = T extends [Nullable<(infer U extends string) | number>] ? U : never;`
    },
    {
      code: `${IMPORT}\nlet nothing: null | null;`,
      errors: [{ messageId: "useNullable" }],
      output: null
    },
    {
      code: `${IMPORT}\ntype Box<Nullable> = { name: string | null; other: Nullable };`,
      errors: [{ messageId: "useNullable" }],
      output: null
    },
    {
      code: `${IMPORT}\nfunction read() { type Nullable = string; let name: string | null; }`,
      errors: [{ messageId: "useNullable" }],
      output: null
    },
    {
      code: `import type { UnionOf as Nullable } from "@thresholdkit/utilities";\nlet name: string | null;`,
      errors: [{ messageId: "useNullable" }],
      output: null
    },
    {
      code: `import type { Nullable } from "./nullable";\nlet name: string | null;`,
      errors: [{ messageId: "useNullable" }],
      output: null
    },
    {
      code: `${IMPORT}\nlet value: (() => number) | string | null;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\nlet value: Nullable<(() => number) | string>;`
    },
    {
      code: `${IMPORT}\nlet value: string | (new () => Date) | null;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\nlet value: Nullable<string | (new () => Date)>;`
    },
    {
      code: `${IMPORT}\nlet value: (Flag extends true ? 1 : 2) | string | null;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\nlet value: Nullable<(Flag extends true ? 1 : 2) | string>;`
    },
    {
      code: `${IMPORT}\nlet value: (() => number) | null;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\nlet value: Nullable<() => number>;`
    },
    {
      code: `let name: string | null;`,
      errors: [{ messageId: "useNullable" }],
      output: null
    },
    {
      code: `let name: null | string;`,
      errors: [{ messageId: "useNullable" }],
      output: null
    },
    {
      code: `type Pair = { id: string } | null;`,
      errors: [{ messageId: "useNullable" }],
      output: null
    },
    {
      code: `${IMPORT}\nlet name: string | null;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\nlet name: Nullable<string>;`
    },
    {
      code: `${IMPORT}\nlet name: null | string;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\nlet name: Nullable<string>;`
    },
    {
      code: `${IMPORT}\ntype Choice = A | B | null;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\ntype Choice = Nullable<A | B>;`
    },
    {
      code: `${IMPORT}\ntype Choice = null | A | B;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\ntype Choice = Nullable<A | B>;`
    },
    {
      code: `${IMPORT}\nlet name: string | null | undefined;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\nlet name: Nullable<string | undefined>;`
    },
    {
      code: `${IMPORT}\nlet load: (() => void) | null;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\nlet load: Nullable<() => void>;`
    },
    {
      code: `${IMPORT}\nlet rows: (Row | null)[];`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\nlet rows: (Nullable<Row>)[];`
    },
    {
      code: `${IMPORT}\nlet found: Promise<Item | null>;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\nlet found: Promise<Nullable<Item>>;`
    },
    {
      code: `import { type Nullable, unique } from "@thresholdkit/utilities";\nlet name: string | null;`,
      errors: [{ messageId: "useNullable" }],
      output: `import { type Nullable, unique } from "@thresholdkit/utilities";\nlet name: Nullable<string>;`
    },
    {
      code: `import type { Nullable } from "./types";\nlet name: string | null;`,
      errors: [{ messageId: "useNullable" }],
      output: null
    },
    {
      code: `${IMPORT}\nlet name: string | /* kept */ null;`,
      errors: [{ messageId: "useNullable" }],
      output: null
    },
    {
      code: `${IMPORT}\nlet outer: Nullable<string | null>;`,
      errors: [{ messageId: "useNullable" }],
      output: `${IMPORT}\nlet outer: Nullable<Nullable<string>>;`
    }
  ],
  valid: [
    `type Maybe = Nullable<string>;`,
    `let nothing: null = null;`,
    `type Bare = null;`,
    `let pair: [string, null];`,
    `let box: Box<null>;`,
    `let name: string | undefined;`,
    `let choice: "a" | "b";`,
    `type Nullable<Value> = Value | null;`,
    `export type Nullable<Value> = Value | null;`
  ]
});
