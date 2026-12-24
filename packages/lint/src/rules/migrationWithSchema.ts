import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import { calleeName } from "../utils/ast";
import { isMigrationFile } from "../utils/migrationFile";

const isDbWithSchemaCall = (node: ESTree.Node): node is ESTree.CallExpression =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  node.callee.object.type === "Identifier" &&
  node.callee.object.name === "db" &&
  calleeName(node) === "withSchema";

// A schema's name constant, such as `ENGINE_SCHEMA`: it names the target as surely as a string does.
const hasConstantSchema = (call: ESTree.CallExpression): boolean =>
  call.arguments[0]?.type === "Identifier" && /^[A-Z][A-Z0-9_]*$/.test(call.arguments[0].name);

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
        const hasUnnamedSchema = isDbWithSchemaCall(object) && !hasConstantSchema(object);

        if (isDbRoot || hasUnnamedSchema) {
          context.report({ messageId: "missingWithSchema", node });
        }
      }
    };
  },
  meta: {
    messages: {
      missingWithSchema:
        "Start migration schema statements with db.withSchema(<SCHEMA constant>) so the target schema is explicit."
    },
    schema: [],
    type: "problem"
  }
});
