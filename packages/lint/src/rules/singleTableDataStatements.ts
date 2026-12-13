import type { Nullable } from "@thresholdkit/shared-utilities/types";

import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import { calleeName } from "../utils/ast";
import { isMigrationFile } from "../utils/migrationFile";

const multiTableJoins = new Set(["innerJoin", "leftJoin", "selectFrom"]);
const dataStatements = new Set(["updateTable", "deleteFrom", "insertInto"]);

// A call's receiver chain (`db.updateTable(…).set(…).where(…)`) runs from the outermost call inward.
const chainHasDataStatement = (call: ESTree.CallExpression): boolean => {
  let current: ESTree.Node = call;

  while (current.type === "CallExpression" && current.callee.type === "MemberExpression") {
    if (dataStatements.has(calleeName(current) ?? "")) {
      return true;
    }
    current = current.callee.object;
  }

  return false;
};

// A join or subquery is inside a data statement when it sits in that statement's chain or argument subtree.
const isInsideDataStatement = (node: ESTree.Node): boolean => {
  for (let current: Nullable<ESTree.Node> = node; current; current = current.parent) {
    if (current.type === "CallExpression" && chainHasDataStatement(current)) {
      return true;
    }
  }

  return false;
};

const chainedAfter = (node: ESTree.CallExpression, statement: string): boolean =>
  node.callee.type === "MemberExpression" &&
  node.callee.object.type === "CallExpression" &&
  calleeName(node.callee.object) === statement;

export const singleTableDataStatements = defineRule({
  create(context) {
    if (!isMigrationFile(context.filename)) {
      return {};
    }

    return {
      CallExpression(node) {
        const name = calleeName(node);
        const isMultiTableClause =
          (name === "from" && chainedAfter(node, "updateTable")) ||
          (name === "using" && chainedAfter(node, "deleteFrom"));
        const isNestedJoin = name !== null && multiTableJoins.has(name) && isInsideDataStatement(node);

        if (isMultiTableClause || isNestedJoin) {
          context.report({ messageId: "multiTableDataStatement", node });
        }
      }
    };
  },
  meta: {
    messages: {
      multiTableDataStatement:
        "Migration data statements touch one table: remove the join, subquery or update-from and delete-using clause."
    },
    schema: [],
    type: "problem"
  }
});
