import type { Nullable } from "@thresholdkit/utilities";

import { P, match } from "ts-pattern";
import { defineRule, type ESTree, type SourceCode } from "vite-plus/lint/plugins";

import { isMemberChain, isRecordKey } from "../utils/matchUtils";

type Node = ESTree.Node;

// `video.status === S.failed || isError` → ["video.status", "S.failed"]: both sides of each
// `===`/`!==` against a key, so the side the tests share (the discriminant) can be found.
type ComparedSides = (args: { test: Node; sourceCode: SourceCode }) => string[];

const comparedSides: ComparedSides = ({ test, sourceCode }) =>
  match(test)
    .returnType<string[]>()
    .with({ type: "LogicalExpression" }, ({ left, right }) => [
      ...comparedSides({ sourceCode, test: left }),
      ...comparedSides({ sourceCode, test: right })
    ])
    .with({ argument: P.select(), operator: "!", type: "UnaryExpression" }, (argument) =>
      comparedSides({ sourceCode, test: argument })
    )
    .with(
      { operator: P.union("===", "!=="), type: "BinaryExpression" },
      ({ left, right }) => isMemberChain(left) && isRecordKey(right),
      ({ left, right }) => [sourceCode.getText(left), sourceCode.getText(right)]
    )
    .otherwise(() => []);

const earlyReturnTest = (statement: Node): Nullable<Node> => {
  if (statement.type !== "IfStatement" || statement.alternate) {
    return null;
  }
  const { consequent } = statement;
  const returned =
    consequent.type === "BlockStatement" && consequent.body.length === 1 ? consequent.body[0] : consequent;

  return returned?.type === "ReturnStatement" ? statement.test : null;
};

// Consecutive `if (…) return …;` tests that end in a plain `return`, so together they pick a value.
const collectReturnChains = (statements: Node[]): { first: Node; tests: Node[] }[] => {
  const chains: { first: Node; tests: Node[] }[] = [];
  let run: { statement: Node; test: Node }[] = [];

  for (const statement of statements) {
    const test = earlyReturnTest(statement);

    if (test) {
      run.push({ statement, test });
      continue;
    }
    const [head] = run;

    if (head && statement.type === "ReturnStatement") {
      chains.push({ first: head.statement, tests: run.map((entry) => entry.test) });
    }
    run = [];
  }

  return chains;
};

const sharedSide = (sidesPerTest: string[][]): string | undefined => {
  const [first = [], ...rest] = sidesPerTest.filter((sides) => sides.length);

  return rest.length ? first.find((side) => rest.some((sides) => sides.includes(side))) : undefined;
};

/**
 * `prefer-match-in-jsx` covers early returns on plain `===` tests. This catches the ones it can't
 * fix: a discriminant compared in two or more tests, mixed with other conditions by `||`/`&&`.
 * Report only: the match has to be built from what the conditions mean.
 */
export const preferMatchOverCompoundIfs = defineRule({
  create(context) {
    const { sourceCode } = context;

    return {
      BlockStatement(node) {
        for (const { first, tests } of collectReturnChains(node.body)) {
          if (tests.length < 2 || !tests.some((test) => test.type === "LogicalExpression")) {
            continue;
          }
          const subject = sharedSide(tests.map((test) => comparedSides({ sourceCode, test })));

          if (!subject) {
            continue;
          }
          context.report({ data: { subject }, messageId: "compoundIfs", node: first });
        }
      }
    };
  },
  meta: {
    docs: {
      description:
        "Use ts-pattern `match` instead of early returns that test a discriminant mixed with other conditions."
    },
    messages: {
      compoundIfs:
        "These early returns test `{{subject}}` mixed with other conditions — `match` an object of the values instead (conditional-code skill)."
    },
    schema: [],
    type: "suggestion"
  }
});
