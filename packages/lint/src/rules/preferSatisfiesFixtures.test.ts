import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferSatisfiesFixtures } from "./preferSatisfiesFixtures";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

const fixtureFile = { filename: "/repo/src/testing/mocks/hubs.ts" };

ruleTester.run("fixtures use satisfies", preferSatisfiesFixtures, {
  invalid: [
    {
      ...fixtureFile,
      code: `export const mockHubs: HubResponse[] = [{ id: "h", city: "Oslo" }];`,
      errors: [
        {
          data: { type: "HubResponse[]" },
          messageId: "useSatisfies",
          suggestions: [
            {
              data: { type: "HubResponse[]" },
              messageId: "applySatisfies",
              output: `export const mockHubs = [{ id: "h", city: "Oslo" }] as const satisfies HubResponse[];`
            }
          ]
        }
      ]
    },
    {
      code: `const parcel: ParcelSummary = { id: "p9", state: ParcelState.held };`,
      errors: [
        {
          messageId: "useSatisfies",
          suggestions: [
            {
              messageId: "applySatisfies",
              output: `const parcel = { id: "p9", state: ParcelState.held } as const satisfies ParcelSummary;`
            }
          ]
        }
      ],
      filename: "/repo/src/features/tracking/Tracker.test.tsx"
    },
    {
      code: `export const hubRows: HubRow[] = [{ id: "h" }];`,
      errors: [
        {
          messageId: "useSatisfies",
          suggestions: [
            {
              messageId: "applySatisfies",
              output: `export const hubRows = [{ id: "h" }] as const satisfies HubRow[];`
            }
          ]
        }
      ],
      filename: "/repo/src/testing/hubFixtures.testUtils.ts"
    },
    {
      code: `export const hubRows: HubRow[] = [{ id: "h" }];`,
      errors: [
        {
          messageId: "useSatisfies",
          suggestions: [
            {
              messageId: "applySatisfies",
              output: `export const hubRows = [{ id: "h" }] as const satisfies HubRow[];`
            }
          ]
        }
      ],
      filename: "/repo/src/hubs/hubs.benchmark.ts"
    }
  ],
  valid: [
    {
      ...fixtureFile,
      code: `export const mockHubs = [{ id: "h" }] as const satisfies HubResponse[];`
    },
    { code: `const tuning: Settings = { retries: 3 };`, filename: "/repo/src/utils/tuning.ts" },
    { ...fixtureFile, code: `const labels: Record<Level, string> = { high: "High" };` },
    { ...fixtureFile, code: `const meta: Meta<typeof Dial> = { title: "UI/Dial" };` },
    { ...fixtureFile, code: `const actions: Action[] = [{ name: "b", run: () => stop() }];` },
    { ...fixtureFile, code: `let pending: Hub[] = [{ id: "h" }];` },
    { ...fixtureFile, code: `const collected: Hub[] = [];` },
    { ...fixtureFile, code: `const combined: Hub[] = [...(first[i] ?? []), ...(second[i] ?? [])];` }
  ]
});
