import type { Nullable } from "@thresholdkit/utilities";
import type { ESTree } from "vite-plus/lint/plugins";

type Node = ESTree.Node;
// `ESTree.Function` covers both FunctionDeclaration and FunctionExpression.
export type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

export const isFunction = (node: Nullable<Node> | undefined): node is FunctionNode =>
  node?.type === "ArrowFunctionExpression" ||
  node?.type === "FunctionExpression" ||
  node?.type === "FunctionDeclaration";

// Child nodes in source order, for walks the visitor API can't express (e.g. "inside this block").
export const childNodes = (node: Node): Node[] => {
  const children: Node[] = [];

  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") {
      continue;
    }
    const candidates = Array.isArray(value) ? value : [value];

    for (const candidate of candidates) {
      if (candidate && typeof candidate === "object" && typeof candidate.type === "string") {
        children.push(candidate as Node);
      }
    }
  }

  return children.toSorted((a, b) => a.start - b.start);
};

// First node under `root` (depth-first, source order) matching `predicate`, without entering
// Nodes for which `skip` holds.
export const findDescendant = ({
  root,
  predicate,
  skip
}: {
  root: Node;
  predicate: (node: Node) => boolean;
  skip: (node: Node) => boolean;
}): Nullable<Node> => {
  for (const child of childNodes(root)) {
    if (skip(child)) {
      continue;
    }

    if (predicate(child)) {
      return child;
    }
    const found = findDescendant({ predicate, root: child, skip });

    if (found) {
      return found;
    }
  }

  return null;
};

export const calleeName = (call: ESTree.CallExpression): Nullable<string> => {
  const { callee } = call;

  switch (callee.type) {
    case "Identifier": {
      return callee.name;
    }
    case "MemberExpression": {
      return !callee.computed && callee.property.type === "Identifier" ? callee.property.name : null;
    }
    default: {
      return null;
    }
  }
};

export const isGeneratedOrVendor = (filename: string): boolean => /\/(?:vendor|gen|node_modules|dist)\//.test(filename);
