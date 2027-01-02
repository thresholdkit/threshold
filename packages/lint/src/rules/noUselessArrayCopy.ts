import type { Nullable } from "@thresholdkit/utilities";

import { match, P } from "ts-pattern";
import { defineRule, type ESTree, type Scope, type SourceCode } from "vite-plus/lint/plugins";

import { copiedSource } from "../utils/arrayCopy";
import { calleeName } from "../utils/ast";
import { unwrapExpression } from "../utils/matchUtils";

type Node = ESTree.Node;

// These return a new array (or a plain value) and never touch the receiver, so a copy before
// them is wasted. `forEach` is left out: its callback can mutate the source while iterating.
const NON_MUTATING = new Set([
  "map",
  "filter",
  "flatMap",
  "slice",
  "concat",
  "flat",
  "toSorted",
  "toReversed",
  "toSpliced",
  "with",
  "find",
  "findLast",
  "findIndex",
  "findLastIndex",
  "some",
  "every",
  "reduce",
  "reduceRight",
  "includes",
  "indexOf",
  "lastIndexOf",
  "join"
]);

const ARRAY_RETURNING = new Set([
  "map",
  "filter",
  "flatMap",
  "slice",
  "concat",
  "flat",
  "toSorted",
  "toReversed",
  "toSpliced",
  "with"
]);

const ARRAY_STATICS = new Set(["Object.keys", "Object.values", "Object.entries", "Array.from"]);

const isArrayValue = (node: Node): boolean => {
  if (node.type === "ArrayExpression") {
    return true;
  }

  if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") {
    return false;
  }
  const { object, property, computed } = node.callee;

  if (computed || property.type !== "Identifier") {
    return false;
  }

  return object.type === "Identifier" && ARRAY_STATICS.has(`${object.name}.${property.name}`)
    ? true
    : ARRAY_RETURNING.has(property.name);
};

const ARRAY_TYPES = new Set(["Array", "ReadonlyArray", "ReadonlyList"]);

type IsArrayType = (type: Node) => boolean;

const isArrayType: IsArrayType = (type) =>
  match(type)
    .returnType<boolean>()
    .with({ type: P.union("TSArrayType", "TSTupleType") }, () => true)
    .with({ operator: "readonly", type: "TSTypeOperator", typeAnnotation: P.select() }, (inner) => isArrayType(inner))
    .with({ type: "TSTypeReference", typeName: { name: P.select(P.string), type: "Identifier" } }, (name) =>
      ARRAY_TYPES.has(name)
    )
    .otherwise(() => false);

// The type written for a name: its own, `(list: X[])`, or that of its field, `({ list }: { list: X[] })`.
const writtenType = (name: Node): Nullable<Node> => {
  if (name.type !== "Identifier") {
    return null;
  }

  if (name.typeAnnotation) {
    return name.typeAnnotation.typeAnnotation;
  }
  const property = name.parent;
  const pattern = property.parent;

  if (property.type !== "Property" || property.value !== name || pattern?.type !== "ObjectPattern") {
    return null;
  }
  const { key } = property;
  const written = pattern.typeAnnotation?.typeAnnotation;

  if (key.type !== "Identifier" || written?.type !== "TSTypeLiteral") {
    return null;
  }

  for (const member of written.members) {
    if (member.type === "TSPropertySignature" && member.key.type === "Identifier" && member.key.name === key.name) {
      return member.typeAnnotation?.typeAnnotation ?? null;
    }
  }

  return null;
};

// Without types, `[...xs]` is only a useless copy when `xs` is provably an array: made as one, or
// written as one in its type. A Map or Set spread is what makes it one, so unknown sources (params
// without an array type, imports, members) are left alone.
const isKnownArray = ({ node, sourceCode }: { node: Node; sourceCode: SourceCode }): boolean => {
  if (node.type !== "Identifier") {
    return false;
  }

  for (let scope: Nullable<Scope> = sourceCode.getScope(node); scope; scope = scope.upper) {
    const variable = scope.set.get(node.name);

    if (!variable) {
      continue;
    }
    const [def] = variable.defs;

    if (!def || variable.defs.length > 1) {
      return false;
    }
    const written = writtenType(def.name);

    return written
      ? isArrayType(written)
      : def.node.type === "VariableDeclarator" &&
          def.node.id.type === "Identifier" &&
          def.node.init !== null &&
          isArrayValue(unwrapExpression(def.node.init));
  }

  return false;
};

export const noUselessArrayCopy = defineRule({
  create(context) {
    const { sourceCode } = context;

    return {
      CallExpression(node) {
        const method = calleeName(node);

        if (!method || !NON_MUTATING.has(method) || node.callee.type !== "MemberExpression" || node.callee.computed) {
          return;
        }
        const { object } = node.callee;
        const source = copiedSource(object);
        // `slice()` only exists on arrays; a spread needs the source proven an array.
        const isSlice = object.type === "CallExpression";

        if (!source || !(isSlice || isKnownArray({ node: source, sourceCode }))) {
          return;
        }
        context.report({
          data: { method },
          fix: (fixer) => fixer.replaceText(object, sourceCode.getText(source)),
          messageId: "dropCopy",
          node: node.callee.property
        });
      }
    };
  },
  meta: {
    docs: {
      description: "Don't copy an array just to call a non-mutating method on the copy."
    },
    fixable: "code",
    messages: {
      dropCopy: "`.{{method}}()` doesn't mutate — drop the copy and call it on the array itself."
    },
    schema: [],
    type: "suggestion"
  }
});
