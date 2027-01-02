import { definePlugin } from "vite-plus/lint/plugins";

import { camelCaseSelects } from "./rules/camelCaseSelects";
import { noLiteralUnionType, preferConstForLiteralTypes } from "./rules/literalTypeRules";
import { migrationWithSchema } from "./rules/migrationWithSchema";
import { namedTableConstraints } from "./rules/namedTableConstraints";
import { noDeepRelativeImports } from "./rules/noDeepRelativeImports";
import { noDuplicateIdLiterals } from "./rules/noDuplicateIdLiterals";
import noInternalConstantsInTests from "./rules/noInternalConstantsInTests";
import { noMatchSubjectInHandler } from "./rules/noMatchSubjectInHandler";
import noRawKyselySql from "./rules/noRawKyselySql";
import noReexport from "./rules/noReexport";
import { noSchemaLiterals } from "./rules/noSchemaLiterals";
import { noSelectAll } from "./rules/noSelectAll";
import { noUselessArrayCopy } from "./rules/noUselessArrayCopy";
import { preferDestructuredMockIds } from "./rules/preferDestructuredMockIds";
import { preferFlatMap } from "./rules/preferFlatMap";
import { preferImmutableArrayMethods } from "./rules/preferImmutableArrayMethods";
import { preferIsMatching } from "./rules/preferIsMatching";
import { preferMatchOverCompoundIfs } from "./rules/preferMatchOverCompoundIfs";
import { preferMatchOverSwitch } from "./rules/preferMatchOverSwitch";
import { preferMatchReturnType } from "./rules/preferMatchReturnType";
import { preferNullable } from "./rules/preferNullable";
import { preferPSelect } from "./rules/preferPSelect";
import { preferReadonlyUtility } from "./rules/preferReadonlyUtility";
import { preferRecordOverMatch } from "./rules/preferRecordOverMatch";
import { preferSatisfiesFixtures } from "./rules/preferSatisfiesFixtures";
import { singleTableDataStatements } from "./rules/singleTableDataStatements";
import { requireModuleFolder } from "./rules/structureRules";
import { noRepeatedTestSetup } from "./rules/testBoilerplateRules";
import { uuidIds } from "./rules/uuidIds";

export default definePlugin({
  meta: { name: "@thresholdkit/lint" },
  rules: {
    "camel-case-selects": camelCaseSelects,
    "migration-with-schema": migrationWithSchema,
    "named-table-constraints": namedTableConstraints,
    "no-deep-relative-imports": noDeepRelativeImports,
    "no-duplicate-id-literals": noDuplicateIdLiterals,
    "no-internal-constants-in-tests": noInternalConstantsInTests,
    "no-literal-union-type": noLiteralUnionType,
    "no-match-subject-in-handler": noMatchSubjectInHandler,
    "no-raw-kysely-sql": noRawKyselySql,
    "no-reexport": noReexport,
    "no-repeated-test-setup": noRepeatedTestSetup,
    "no-schema-literals": noSchemaLiterals,
    "no-select-all": noSelectAll,
    "no-useless-array-copy": noUselessArrayCopy,
    "prefer-const-for-literal-types": preferConstForLiteralTypes,
    "prefer-destructured-mock-ids": preferDestructuredMockIds,
    "prefer-flat-map": preferFlatMap,
    "prefer-immutable-array-methods": preferImmutableArrayMethods,
    "prefer-is-matching": preferIsMatching,
    "prefer-match-over-compound-ifs": preferMatchOverCompoundIfs,
    "prefer-match-over-switch": preferMatchOverSwitch,
    "prefer-match-return-type": preferMatchReturnType,
    "prefer-nullable": preferNullable,
    "prefer-p-select": preferPSelect,
    "prefer-readonly-utility": preferReadonlyUtility,
    "prefer-record-over-match": preferRecordOverMatch,
    "prefer-satisfies-fixtures": preferSatisfiesFixtures,
    "require-module-folder": requireModuleFolder,
    "single-table-data-statements": singleTableDataStatements,
    "uuid-ids": uuidIds
  }
});
