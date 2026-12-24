import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import { calleeName } from "../utils/ast";

const schemaCalls = new Set(["createSchema", "dropSchema", "withSchema"]);

// A template with expressions is composed from something else, such as a constant, and passes.
const isLiteralName = (node: ESTree.Node | undefined) =>
  (node?.type === "Literal" && typeof node.value === "string") ||
  (node?.type === "TemplateLiteral" && node.expressions.length === 0);

export const noSchemaLiterals = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        const name = calleeName(node);
        const [schema] = node.arguments;

        if (
          node.callee.type === "MemberExpression" &&
          name !== null &&
          schemaCalls.has(name) &&
          isLiteralName(schema)
        ) {
          context.report({ messageId: "useConstant", node });
        }
      }
    };
  },
  meta: {
    messages: {
      useConstant: "Use the schema's constant instead of writing its name here."
    },
    schema: [],
    type: "problem"
  }
});
