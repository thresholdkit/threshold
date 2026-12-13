import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import { calleeName } from "../utils/ast.js";
import { isMigrationFile } from "../utils/migrationFile.js";

const isDbWithSchemaCall = (node: ESTree.Node): node is ESTree.CallExpression =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  node.callee.object.type === "Identifier" &&
  node.callee.object.name === "db" &&
  calleeName(node) === "withSchema";

const hasLiteralSchema = (call: ESTree.CallExpression): boolean =>
  call.arguments[0]?.type === "Literal" && typeof call.arguments[0].value === "string";

export const migrationWithSchema = defineRule({
  create(context) {
    if (!isMigrationFile(context.filename)) {
      return {};
    }

    return {
      MemberExpression(node) {
        if (node.computed || node.property.type !== "Identifier" || node.property.name !== "schema") {
          return;
        }
        const { object } = node;
        const isDbRoot = object.type === "Identifier" && object.name === "db";
        const hasNonLiteralSchema = isDbWithSchemaCall(object) && !hasLiteralSchema(object);

        if (isDbRoot || hasNonLiteralSchema) {
          context.report({ messageId: "missingWithSchema", node });
        }
      }
    };
  },
  meta: {
    messages: {
      missingWithSchema:
        'Start migration schema statements with db.withSchema("<name>") so the target schema is explicit.'
    },
    schema: [],
    type: "problem"
  }
});
