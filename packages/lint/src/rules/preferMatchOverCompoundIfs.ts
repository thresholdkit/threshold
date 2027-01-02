import type { Nullable } from "@thresholdkit/utilities";

import { P, match } from "ts-pattern";
import { defineRule, type ESTree, type SourceCode } from "vite-plus/lint/plugins";

import { isConstantObjectMember, isMemberChain, isRecordKey } from "../utils/matchUtils";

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

// `policy === policies.onStart` → `policies.onStart`: the member of a constant object that the test
// compares with a member chain. Any `&&`, `||` or `!` around the comparison is looked through.
type ConstantMember = (args: { test: Node; sourceCode: SourceCode }) => Nullable<Node>;

const constantMember: ConstantMember = ({ test, sourceCode }) =>
  match(test)
    .returnType<Nullable<Node>>()
    .with(
      { type: "LogicalExpression" },
      ({ left, right }) => constantMember({ sourceCode, test: left }) ?? constantMember({ sourceCode, test: right })
    )
    .with({ argument: P.select(), operator: "!", type: "UnaryExpression" }, (argument) =>
      constantMember({ sourceCode, test: argument })
    )
    .with({ operator: P.union("===", "!=="), type: "BinaryExpression" }, ({ left, right }) =>
      constantOperand({ left, right, sourceCode })
    )
    .otherwise(() => null);

const constantOperand = ({
  left,
  right,
  sourceCode
}: {
  left: Node;
  right: Node;
  sourceCode: SourceCode;
}): Nullable<Node> => {
  if (isConstantObjectMember({ node: right, sourceCode }) && isMemberChain(left)) {
    return right;
  }

  if (isConstantObjectMember({ node: left, sourceCode }) && isMemberChain(right)) {
    return left;
  }

  return null;
};

// `return policy === policies.onStart ? a : b`: one branch takes every member the test does not name.
const absorbingBranch = ({ statement, sourceCode }: { statement: Node; sourceCode: SourceCode }): Nullable<Node> =>
  statement.type === "ReturnStatement" && statement.argument?.type === "ConditionalExpression"
    ? constantMember({ sourceCode, test: statement.argument.test })
    : null;

// `return x satisfies never`: the last return already proves nothing is left to take.
const provesRestEmpty = (statement: Node): boolean =>
  statement.type === "ReturnStatement" &&
  statement.argument?.type === "TSSatisfiesExpression" &&
  statement.argument.typeAnnotation.type === "TSNeverKeyword";

// `policy === policies.onStart` → `policy`: the member chain that a plain `===` compares with a member
// of a constant object. Any other test gives null.
const constantSubject = ({ test, sourceCode }: { test: Node; sourceCode: SourceCode }): Nullable<string> => {
  if (test.type !== "BinaryExpression" || test.operator !== "===") {
    return null;
  }
  const member = constantMember({ sourceCode, test });

  if (!member) {
    return null;
  }
  const subject = member === test.right ? test.left : test.right;

  return isConstantObjectMember({ node: subject, sourceCode }) ? null : sourceCode.getText(subject);
};

// Early returns on one subject against members of a constant object, ending in a plain `return`: the
// last return takes every member the tests do not name.
const constantChainSubject = ({
  last,
  sourceCode,
  tests
}: {
  last: Node;
  sourceCode: SourceCode;
  tests: Node[];
}): Nullable<string> => {
  if (tests.length < 2 || provesRestEmpty(last)) {
    return null;
  }
  const [subject, ...rest] = tests.map((test) => constantSubject({ sourceCode, test }));

  return subject && rest.every((other) => other === subject) ? subject : null;
};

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
const collectReturnChains = (statements: Node[]): { first: Node; last: Node; tests: Node[] }[] => {
  const chains: { first: Node; last: Node; tests: Node[] }[] = [];
  let run: { statement: Node; test: Node }[] = [];

  for (const statement of statements) {
    const test = earlyReturnTest(statement);

    if (test) {
      run.push({ statement, test });
      continue;
    }
    const [head] = run;

    if (head && statement.type === "ReturnStatement") {
      chains.push({ first: head.statement, last: statement, tests: run.map((entry) => entry.test) });
    }
    run = [];
  }

  return chains;
};

const sharedSide = (sidesPerTest: string[][]): string | undefined => {
  const [first = [], ...rest] = sidesPerTest.filter((sides) => sides.length);

  return rest.length ? first.find((side) => rest.some((sides) => sides.includes(side))) : undefined;
};

const compoundSubject = ({ tests, sourceCode }: { tests: Node[]; sourceCode: SourceCode }): string | undefined =>
  tests.length < 2 || !tests.some((test) => test.type === "LogicalExpression")
    ? undefined
    : sharedSide(tests.map((test) => comparedSides({ sourceCode, test })));

/**
 * Reports early-return chains that pick a value from one discriminant in a way a new member can slip
 * through: a discriminant compared in two or more tests, mixed with other conditions by `||`/`&&`;
 * a final ternary that compares a member of a constant object, where one branch takes every other
 * member; or early returns on members of a constant object that end in a plain `return`, which takes
 * every member the tests do not name. Each chain gets one report.
 * Report only: the match has to be built from what the conditions mean.
 */
export const preferMatchOverCompoundIfs = defineRule({
  create(context) {
    const { sourceCode } = context;

    return {
      BlockStatement(node) {
        for (const { first, last, tests } of collectReturnChains(node.body)) {
          const subject = compoundSubject({ sourceCode, tests });

          if (subject) {
            context.report({ data: { subject }, messageId: "compoundIfs", node: first });
            continue;
          }
          const member = absorbingBranch({ sourceCode, statement: last });

          if (member) {
            context.report({ data: { value: sourceCode.getText(member) }, messageId: "absorbedMembers", node: last });
            continue;
          }
          const constantSubjectText = constantChainSubject({ last, sourceCode, tests });

          if (constantSubjectText) {
            context.report({
              data: { subject: constantSubjectText },
              messageId: "constantMemberChain",
              node: first
            });
          }
        }
      }
    };
  },
  meta: {
    docs: {
      description:
        "Use ts-pattern `match` instead of early returns that test a discriminant mixed with other conditions, early returns on members of a constant object whose last return takes the rest, or a ternary of which one branch takes the other members of a constant object."
    },
    messages: {
      absorbedMembers:
        "One branch of this ternary takes every member besides `{{value}}`, so a new one never fails to compile — `match` an object of the values with `.exhaustive()` instead (conditional-code skill).",
      compoundIfs:
        "These early returns test `{{subject}}` mixed with other conditions — `match` an object of the values instead (conditional-code skill).",
      constantMemberChain:
        "The last return of these early returns takes every member of `{{subject}}` that they do not name, so a new member never fails to compile — `match` an object of the values with `.exhaustive()` instead (conditional-code skill)."
    },
    schema: [],
    type: "suggestion"
  }
});
