import { RuleTester } from "vite-plus/lint/plugins-dev";
import { describe, it } from "vite-plus/test";

import { preferDestructuredMockIds } from "./preferDestructuredMockIds.js";

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { parserOptions: { lang: "tsx" } } });

ruleTester.run("destructured mock ids", preferDestructuredMockIds, {
  invalid: [
    {
      code: `import { mockCouriers } from "./courierData";

export const lanes = [{ courierId: mockCouriers[0].id }, { courierId: mockCouriers[0]!.id }];`,
      errors: [
        {
          data: { array: "mockCouriers", field: "id", index: "0", name: "courierIdMock" },
          messageId: "destructure"
        },
        {
          data: { array: "mockCouriers", field: "id", index: "0", name: "courierIdMock" },
          messageId: "destructure"
        }
      ],
      output: `import { mockCouriers } from "./courierData";

const [{ id: courierIdMock }] = mockCouriers;

export const lanes = [{ courierId: courierIdMock }, { courierId: courierIdMock }];`
    },
    {
      code: `export const mockHubs = [{ id: "h" }];

export const crates = [{ hubId: mockHubs[0].id }];`,
      errors: [
        {
          data: { array: "mockHubs", field: "id", index: "0", name: "hubIdMock" },
          messageId: "destructure"
        }
      ],
      output: `export const mockHubs = [{ id: "h" }];

const [{ id: hubIdMock }] = mockHubs;

export const crates = [{ hubId: hubIdMock }];`
    },
    {
      code: `import { mockRiders } from "./m"; const nightRiderIdMock = mockRiders[2].id;`,
      errors: [{ data: { array: "mockRiders", index: "2" }, messageId: "destructureNamed" }],
      output: `import { mockRiders } from "./m"; const [, , { id: nightRiderIdMock }] = mockRiders;`
    },
    {
      code: `import { mockRiders } from "./m"; use(mockRiders[1].callsign);`,
      errors: [{ data: { array: "mockRiders", index: "1" }, messageId: "destructureNamed" }],
      output: null
    },
    {
      code: `import { mockCouriers } from "./m"; const courierIdMock = "x"; use(mockCouriers[0].id);`,
      errors: [{ messageId: "destructure" }],
      output: null
    }
  ],
  valid: [
    `import { mockCouriers } from "./m"; const [{ id: courierIdMock }] = mockCouriers; use(courierIdMock);`,
    `const id = routes[0].id;`
  ]
});
