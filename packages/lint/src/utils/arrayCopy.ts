import type { Nullable } from "@thresholdkit/shared-utilities/types";
import type { ESTree } from "vite-plus/lint/plugins";

import { calleeName } from "./ast";

type Node = ESTree.Node;

// `[...xs]` or `xs.slice()` — a copy made only so the mutating method doesn't touch `xs`.
export const copiedSource = (receiver: Node): Nullable<Node> => {
  if (receiver.type === "ArrayExpression" && receiver.elements.length === 1) {
    const [element] = receiver.elements;

    return element?.type === "SpreadElement" ? element.argument : null;
  }

  return receiver.type === "CallExpression" &&
    calleeName(receiver) === "slice" &&
    !receiver.arguments.length &&
    receiver.callee.type === "MemberExpression"
    ? receiver.callee.object
    : null;
};
