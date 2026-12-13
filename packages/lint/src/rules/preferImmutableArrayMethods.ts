import { defineRule } from "vite-plus/lint/plugins";

import { copiedSource } from "../utils/arrayCopy.js";
import { calleeName } from "../utils/ast.js";

// A Map, not an object literal: `COPYING["toString"]` would find Object.prototype's.
const COPYING = new Map([
  ["sort", "toSorted"],
  ["reverse", "toReversed"]
]);

export const preferImmutableArrayMethods = defineRule({
  create(context) {
    const { sourceCode } = context;

    return {
      CallExpression(node) {
        const method = calleeName(node);
        const replacement = method ? COPYING.get(method) : undefined;

        if (!method || !replacement || node.callee.type !== "MemberExpression" || node.callee.computed) {
          return;
        }
        const source = copiedSource(node.callee.object);

        if (!source) {
          context.report({
            data: { method, replacement },
            messageId: "inPlace",
            node: node.callee.property
          });

          return;
        }
        // Safe without types: if `source` isn't an array (a Set, an iterator), `.toSorted()`
        // fails type-checking in the same `vp check` run instead of changing behavior.
        const args = node.arguments.map((argument) => sourceCode.getText(argument)).join(", ");
        const receiver = sourceCode.getText(source);
        const needsParens = !/^[\w$.?[\]()]+$/.test(receiver) || source.type === "AwaitExpression";
        context.report({
          data: { replacement },
          fix: (fixer) =>
            fixer.replaceText(node, `${needsParens ? `(${receiver})` : receiver}.${replacement}(${args})`),
          messageId: "dropCopy",
          node: node.callee.property
        });
      }
    };
  },
  meta: {
    docs: {
      description: "Use toSorted()/toReversed() instead of copying and mutating, or mutating in place."
    },
    fixable: "code",
    messages: {
      dropCopy: "Use `.{{replacement}}()` — it returns a new array, so the copy isn't needed.",
      inPlace: "`.{{method}}()` mutates the array in place — use `.{{replacement}}()` and work with the result."
    },
    schema: [],
    type: "suggestion"
  }
});
