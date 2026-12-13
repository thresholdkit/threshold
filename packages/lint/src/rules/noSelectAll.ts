import { defineRule } from "vite-plus/lint/plugins";

import { calleeName } from "../utils/ast.js";

const allColumnsCalls = new Set(["selectAll", "returningAll"]);

export const noSelectAll = defineRule({
  create(context) {
    return {
      CallExpression(node) {
        const name = calleeName(node);

        if (node.callee.type === "MemberExpression" && name !== null && allColumnsCalls.has(name)) {
          context.report({ messageId: "explicitColumns", node });
        }
      }
    };
  },
  meta: {
    messages: {
      explicitColumns: "List the columns instead of selectAll or returningAll."
    },
    schema: [],
    type: "problem"
  }
});
