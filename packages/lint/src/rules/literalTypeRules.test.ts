import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { noLiteralUnionType, preferConstForLiteralTypes } from "./literalTypeRules.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

ruleTester.run("literal unions become const-backed keys", preferConstForLiteralTypes, {
  invalid: [
    {
      code: `type Wire = { kind: "ping"; size: number } | { kind: "pong"; seq: number };
             const handle = (frame: Wire) => {
               if (frame.kind === "ping") return { kind: "ack" };
               return { kind: "pong" };
             };`,
      errors: [
        { data: { key: "ping", line: "3", value: "ping" }, messageId: "inlineLiteral" },
        { data: { key: "pong", line: "4", value: "pong" }, messageId: "inlineLiteral" }
      ]
    },
    {
      code: `type Sizing = { fit?: "snug" | "loose" };
             const pad = ({ fit }: Sizing) => fit === "snug" ? "p-2" : "";`,
      errors: [{ messageId: "inlineLiteral" }]
    },
    {
      code: `const pickSide = ({ wing }: { wing: "north" | "south" }) => wing;
             pickSide({ wing: "north" });`,
      errors: [{ messageId: "inlineLiteral" }]
    },
    {
      code: `type Gear = "idle" | "spin";
             const power = (gear: Gear) => { switch (gear) { case "spin": return 1; default: return 0; } };`,
      errors: [{ messageId: "inlineLiteral" }]
    },
    {
      code: `type Tint = "pale-gold";
             const isPale = (tint: Tint) => tint === "pale-gold";`,
      errors: [{ data: { key: "paleGold", line: "2", value: "pale-gold" }, messageId: "inlineLiteral" }]
    }
  ],
  valid: [
    `const modes = { idle: "idle" } as const;
     type Gear = { mode: typeof modes.idle };
     const isIdle = (gear: Gear) => gear.mode === modes.idle;`,
    `type Sizing = { fit?: "snug" | "loose" };`,
    `type Rest = Omit<Settings, "theme">;
     const pickTheme = (settings: Settings) => settings.theme === "theme";`,
    `type Wing = "north" | "south";
     const id = getByRole("north");`,
    `const isLive = (channel: Channel) => channel.status === "live";`
  ]
});

const filename = "/repo/src/lanes/route.ts";

ruleTester.run("literal union aliases", noLiteralUnionType, {
  invalid: [
    {
      code: `type Canvas = "oil" | "gouache";`,
      errors: [{ messageId: "literalUnion" }],
      filename,
      output: `const canvas = { oil: "oil", gouache: "gouache" } as const;
type Canvas = (typeof canvas)[keyof typeof canvas];`
    },
    {
      code: `export type Hue = "sky-blue" | "rose";`,
      errors: [{ messageId: "literalUnion" }],
      filename,
      output: `export const hue = { skyBlue: "sky-blue", rose: "rose" } as const;
export type Hue = (typeof hue)[keyof typeof hue];`
    },
    {
      code: `const hue = 1;
type Hue = "up" | "down";`,
      errors: [{ messageId: "literalUnion" }],
      filename
    }
  ],
  valid: [
    {
      code: `const canvas = { oil: "oil", gouache: "gouache" } as const;
     type Canvas = (typeof canvas)[keyof typeof canvas];`,
      filename
    },
    { code: `type Maybe = "up" | undefined;`, filename },
    { code: `type Loose = "up" | string;`, filename },
    { code: `type Lone = "up";`, filename },
    { code: `type Panel = { wing: "north" | "south" };`, filename }
  ]
});
