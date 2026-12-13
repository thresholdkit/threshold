import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import { ZERO } from "../constants.js";

const CONSTANTS_MODULE = /(?:^|\/)constants(?:\.[cm]?[jt]s)?(?:\/|$)/;
const TEST_FILE = /(?:\.test\.[cm]?[jt]sx?$|\.typetest\.ts$|\.misuse\.ts$|\.testUtils\.ts$|\/test\/)/;

// A type-only import has no value to inline, so it stays allowed.
const isTypeOnly = (node: ESTree.ImportDeclaration): boolean =>
  node.importKind === "type" ||
  (node.specifiers.length > ZERO &&
    node.specifiers.every((specifier) => specifier.type === "ImportSpecifier" && specifier.importKind === "type"));

export default defineRule({
  create(context) {
    if (!TEST_FILE.test(context.filename.replaceAll("\\", "/"))) {
      return {};
    }

    return {
      ImportDeclaration(node) {
        const source = node.source.value;

        if (typeof source === "string" && CONSTANTS_MODULE.test(source) && !isTypeOnly(node)) {
          context.report({ messageId: "inlineLiteral", node: node.source });
        }
      }
    };
  },
  meta: {
    messages: {
      inlineLiteral:
        "Tests and the example app write literals instead of importing internal constants, so a changed constant fails a test."
    },
    schema: [],
    type: "suggestion"
  }
});
