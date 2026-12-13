import type { Nullable } from "@thresholdkit/shared-utilities/types";

import { defineRule, type ESTree, type SourceCode } from "vite-plus/lint/plugins";

import {
  findMatchRoot,
  isMatchCall,
  isMemberChain,
  isRecordKey,
  methodName,
  subjectRoots,
  trackMatchImports
} from "../utils/matchUtils";

type Node = ESTree.Node;

const isStaticValue = (node: Node): boolean =>
  node.type === "Literal" ||
  isMemberChain(node) ||
  (node.type === "TemplateLiteral" && !node.expressions.length) ||
  (node.type === "UnaryExpression" && node.operator === "-" && node.argument.type === "Literal");

const memberChainRoot = (node: Node): Nullable<string> => {
  if (node.type === "Identifier") {
    return node.name;
  }

  if (node.type === "MemberExpression") {
    return memberChainRoot(node.object);
  }

  return null;
};

// A handler reading the matched subject (`() => run.finishedAt`) isn't a fixed value — that's
// `no-match-subject-in-handler`'s case, and the fix there is destructuring, not a Record.
const isStaticHandler = ({ node, subjectNames }: { node: Node; subjectNames: string[] }): boolean =>
  node.type === "ArrowFunctionExpression" &&
  !node.params.length &&
  node.body.type !== "BlockStatement" &&
  isStaticValue(node.body) &&
  !subjectNames.includes(memberChainRoot(node.body) ?? "");

const isRecordShapedArm = ({ arm, subjectNames }: { arm: ESTree.CallExpression; subjectNames: string[] }): boolean => {
  const patterns = arm.arguments.slice(0, -1);
  const handler = arm.arguments.at(-1);

  return (
    patterns.length > 0 &&
    patterns.every(isRecordKey) &&
    handler !== undefined &&
    isStaticHandler({ node: handler, subjectNames })
  );
};

// Walks back from `.exhaustive()`. Returns the `.with` calls, or null when the chain holds anything
// a Record can't express (`.when`, `.narrowType`, a non-match root).
const collectWithArms = ({
  exhaustiveCall,
  matchNames
}: {
  exhaustiveCall: ESTree.CallExpression;
  matchNames: Set<string>;
}): Nullable<ESTree.CallExpression[]> => {
  const arms: ESTree.CallExpression[] = [];
  let current: Node = (exhaustiveCall.callee as ESTree.MemberExpression).object;

  while (current.type === "CallExpression" && current.callee.type === "MemberExpression") {
    const name = methodName(current);

    if (name === "with") {
      arms.push(current);
    } else if (name !== "returnType") {
      return null;
    }
    current = current.callee.object;
  }

  return isMatchCall({ matchNames, node: current }) ? arms : null;
};

const isPUnion = (node: Node): node is ESTree.CallExpression =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  node.callee.object.type === "Identifier" &&
  node.callee.object.name === "P";

const flattenKeys = (pattern: Node): Node[] => (isPUnion(pattern) ? pattern.arguments.flatMap(flattenKeys) : [pattern]);

// `({ [Status.idle]: "gray", json: … })[status]` — inline so values keep their scope; hoisting it to
// a named `Record<K, V>` const is left to the author, who knows the name.
const buildLookup = ({
  arms,
  subject,
  sourceCode
}: {
  arms: ESTree.CallExpression[];
  subject: Node;
  sourceCode: SourceCode;
}): Nullable<string> => {
  const entries = arms.flatMap((arm) => {
    const handler = arm.arguments.at(-1) as ESTree.ArrowFunctionExpression;
    const value = sourceCode.getText(handler.body);

    return arm.arguments
      .slice(0, -1)
      .flatMap(flattenKeys)
      .map((key) => ({
        key: key.type === "Literal" ? sourceCode.getText(key) : `[${sourceCode.getText(key)}]`,
        value
      }));
  });

  // `match` takes the first matching arm, an object literal the last duplicate key.
  if (new Set(entries.map(({ key }) => key)).size !== entries.length) {
    return null;
  }
  const body = entries.map(({ key, value }) => `${key}: ${value}`).join(", ");

  return `({ ${body} })[${sourceCode.getText(subject)}]`;
};

export const preferRecordOverMatch = defineRule({
  create(context) {
    const matchNames = new Set<string>();

    return {
      CallExpression(node) {
        if (!matchNames.size || methodName(node) !== "exhaustive") {
          return;
        }
        const arms = collectWithArms({ exhaustiveCall: node, matchNames });
        const root = findMatchRoot({ call: node, matchNames });

        if (!arms || !root || arms.length < 2) {
          return;
        }
        const subjectNames = root.arguments.flatMap(subjectRoots).map(({ name }) => name);
        const [subject] = root.arguments;

        if (!subject || !arms.every((arm) => isRecordShapedArm({ arm, subjectNames }))) {
          return;
        }
        const lookup = buildLookup({
          arms: arms.toReversed(),
          sourceCode: context.sourceCode,
          subject
        });
        context.report({
          fix: lookup ? (fixer) => fixer.replaceText(node, lookup) : undefined,
          messageId: "preferRecord",
          node
        });
      },
      ImportDeclaration: trackMatchImports(matchNames)
    };
  },
  meta: {
    docs: {
      description: "Use a Record lookup when every ts-pattern branch maps a constant to a fixed value."
    },
    fixable: "code",
    messages: {
      preferRecord:
        "Every branch maps a constant to a fixed value — use a `Record<Key, Value>` lookup instead of `match`."
    },
    schema: [],
    type: "suggestion"
  }
});
