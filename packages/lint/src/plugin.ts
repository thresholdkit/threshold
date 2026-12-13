import { definePlugin } from "vite-plus/lint/plugins";

import { noLiteralUnionType, preferConstForLiteralTypes } from "./rules/literalTypeRules";
import { noDeepRelativeImports } from "./rules/noDeepRelativeImports";
import { noDuplicateIdLiterals } from "./rules/noDuplicateIdLiterals";
import noInternalConstantsInTests from "./rules/noInternalConstantsInTests";
import noReexport from "./rules/noReexport";
import { noUselessArrayCopy } from "./rules/noUselessArrayCopy";
import { preferDestructuredMockIds } from "./rules/preferDestructuredMockIds";
import { preferFlatMap } from "./rules/preferFlatMap";
import { preferImmutableArrayMethods } from "./rules/preferImmutableArrayMethods";
import { preferSatisfiesFixtures } from "./rules/preferSatisfiesFixtures";
import { requireModuleFolder } from "./rules/structureRules";
import { noRepeatedTestSetup } from "./rules/testBoilerplateRules";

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
