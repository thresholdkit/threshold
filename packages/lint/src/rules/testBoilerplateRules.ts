import { defineRule, type ESTree } from "vite-plus/lint/plugins";

import type { Nullable } from "../types.js";

import { ONE, ZERO } from "../constants.js";
import { calleeName, isFunction } from "../utils/ast.js";

type Node = ESTree.Node;

// Statements two tests must share, in a row, to count as one repeated flow.
const MIN_SHARED_STATEMENTS = 3;
const TEST_CALLEES = new Set(["it", "test"]);

type Step = { text: string; node: Node };
type TestFlow = { node: Node; line: number; steps: Step[] };

// Literals differ between near-identical tests (a name, a count), so they don't count as a difference.
const normalize = (text: string): string =>
  text
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""')
    .replace(/\b\d+(?:\.\d+)?\b/g, "0")
    .replace(/\s+/g, " ")
    .trim();

// Assertions are what a test is about; only the setup around them is boilerplate.
const isAssertion = (text: string): boolean => /^(?:await )?expect\b/.test(text);

type Run = { length: number; startInLater: number };

const longestSharedRun = ({ earlier, later }: { earlier: Step[]; later: Step[] }): Run => {
  let best: Run = { length: 0, startInLater: 0 };

  for (let i = 0; i < earlier.length; i += ONE) {
    for (let j = 0; j < later.length; j += ONE) {
      let length = 0;

      while (
        earlier[i + length] &&
        later[j + length] &&
        earlier[i + length]?.text === later[j + length]?.text &&
        !isAssertion(earlier[i + length]?.text ?? "")
      ) {
        length += ONE;
      }

      if (length > best.length) {
        best = { length, startInLater: j };
      }
    }
  }

  return best;
};

export const noRepeatedTestSetup = defineRule({
  create(context) {
    const { sourceCode } = context;
    const flows: TestFlow[] = [];

    return {
      CallExpression(node) {
        const name = calleeName(node);

        if (!name || !TEST_CALLEES.has(name) || node.callee.type !== "Identifier") {
          return;
        }
        const callback = node.arguments.find((argument) => isFunction(argument));

        if (!callback || !isFunction(callback) || callback.body?.type !== "BlockStatement") {
          return;
        }
        flows.push({
          line: sourceCode.getLocFromIndex(node.start).line,
          node,
          steps: callback.body.body.map((statement) => ({
            node: statement,
            text: normalize(sourceCode.getText(statement))
          }))
        });
      },
      "Program:exit"() {
        for (const [index, later] of flows.entries()) {
          const best = flows.slice(ZERO, index).reduce<Nullable<{ line: number; run: Run }>>((current, earlier) => {
            const run = longestSharedRun({ earlier: earlier.steps, later: later.steps });

            return run.length >= MIN_SHARED_STATEMENTS && run.length > (current?.run.length ?? ZERO)
              ? { line: earlier.line, run }
              : current;
          }, null);
          const start = best && later.steps[best.run.startInLater];

          if (!best || !start) {
            continue;
          }
          context.report({
            data: { count: String(best.run.length), line: String(best.line) },
            messageId: "repeated",
            node: start.node
          });
        }
      }
    };
  },
  meta: {
    docs: {
      description:
        "Tests that repeat the same render/interaction flow with small changes share it through a helper (`await openDialog()`, `await fillForm(values)`)."
    },
    messages: {
      repeated:
        "These {{count}} steps repeat the test on line {{line}} (only literals differ). Extract the shared flow into a helper — e.g. `await openDialog()` or `await fillForm(values)` — and call it from both tests."
    },
    schema: [],
    type: "suggestion"
  }
});
