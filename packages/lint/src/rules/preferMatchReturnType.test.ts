import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferMatchReturnType } from "./preferMatchReturnType.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

ruleTester.run("prefer-match-return-type", preferMatchReturnType, {
  invalid: [
    {
      code: `const label = (tone: Tone): string => match(tone).with(P.dark, () => "night").exhaustive();`,
      errors: [{ messageId: "useReturnType" }],
      output: `const label = (tone: Tone) => match(tone).returnType<string>().with(P.dark, () => "night").exhaustive();`
    },
    {
      code: `function label(tone: Tone): string { return match(tone).with(P.dark, () => "night").exhaustive(); }`,
      errors: [{ messageId: "useReturnType" }],
      output: `function label(tone: Tone) { return match(tone).returnType<string>().with(P.dark, () => "night").exhaustive(); }`
    },
    {
      code: `const label = (tone: Tone): string => match(tone).returnType<string>().with(P.dark, () => "night").exhaustive();`,
      errors: [{ messageId: "useReturnType" }],
      output: `const label = (tone: Tone) => match(tone).returnType<string>().with(P.dark, () => "night").exhaustive();`
    }
  ],
  valid: [
    `const label = (tone: Tone) => match(tone).returnType<string>().with(P.dark, () => "night").exhaustive();`,
    `const isNight = (tone: Tone): tone is Night => match(tone).with(P.dark, () => true).otherwise(() => false);`,
    `const label = (tone: Tone): string => { track(tone); return match(tone).with(P.dark, () => "night").exhaustive(); };`,
    `const initial = (word: string): string => word.trim().slice(0, 1) ?? "";`,
    `const label = async (tone: Tone): Promise<string> => match(tone).with(P.dark, () => "night").exhaustive();`,
    `const label = (tone: Tone) => match(tone).with(P.dark, () => "night").exhaustive();`
  ]
});
