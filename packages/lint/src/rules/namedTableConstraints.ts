import { defineRule } from "vite-plus/lint/plugins";

import { calleeName } from "../utils/ast.js";
import { isMigrationFile } from "../utils/migrationFile.js";

const columnLevelConstraints = new Set(["unique", "references"]);
const nullingForeignKeyActions = new Set(["set null", "set default"]);

export const namedTableConstraints = defineRule({
  create(context) {
    if (!isMigrationFile(context.filename)) {
      return {};
    }

    return {
      CallExpression(node) {
        const name = calleeName(node);

        if (name !== null && columnLevelConstraints.has(name)) {
          context.report({ messageId: "columnLevelConstraint", node });
        }

        const [action] = node.arguments;

        if (
          name === "onDelete" &&
          action?.type === "Literal" &&
          typeof action.value === "string" &&
          nullingForeignKeyActions.has(action.value)
        ) {
          context.report({ messageId: "nullingForeignKeyAction", node });
        }
      }
    };
  },
  meta: {
    messages: {
      columnLevelConstraint:
        "Declare unique and foreign key constraints as named table constraints with addUniqueConstraint or addForeignKeyConstraint.",
      nullingForeignKeyAction:
        "onDelete set null and set default are not allowed; use another action or remove the nulling default."
    },
    schema: [],
    type: "problem"
  }
});
