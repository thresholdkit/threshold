import { definePlugin } from "vite-plus/lint/plugins";

import { noLiteralUnionType, preferConstForLiteralTypes } from "./rules/literalTypeRules.js";
import { noDeepRelativeImports } from "./rules/noDeepRelativeImports.js";
import { noDuplicateIdLiterals } from "./rules/noDuplicateIdLiterals.js";
import noInternalConstantsInTests from "./rules/noInternalConstantsInTests.js";
import noReexport from "./rules/noReexport.js";
import { noUselessArrayCopy } from "./rules/noUselessArrayCopy.js";
import { preferDestructuredMockIds } from "./rules/preferDestructuredMockIds.js";
import { preferFlatMap } from "./rules/preferFlatMap.js";
import { preferImmutableArrayMethods } from "./rules/preferImmutableArrayMethods.js";
import { preferSatisfiesFixtures } from "./rules/preferSatisfiesFixtures.js";
import { requireModuleFolder } from "./rules/structureRules.js";
import { noRepeatedTestSetup } from "./rules/testBoilerplateRules.js";

export default definePlugin({
  meta: { name: "@thresholdkit/lint" },
  rules: {
    "no-deep-relative-imports": noDeepRelativeImports,
    "no-duplicate-id-literals": noDuplicateIdLiterals,
    "no-internal-constants-in-tests": noInternalConstantsInTests,
    "no-literal-union-type": noLiteralUnionType,
    "no-reexport": noReexport,
    "no-repeated-test-setup": noRepeatedTestSetup,
    "no-useless-array-copy": noUselessArrayCopy,
    "prefer-const-for-literal-types": preferConstForLiteralTypes,
    "prefer-destructured-mock-ids": preferDestructuredMockIds,
    "prefer-flat-map": preferFlatMap,
    "prefer-immutable-array-methods": preferImmutableArrayMethods,
    "prefer-satisfies-fixtures": preferSatisfiesFixtures,
    "require-module-folder": requireModuleFolder
  }
});
