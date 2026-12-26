import { defineRule } from "vite-plus/lint/plugins";

/**
 * Every `switch` is reported, including one over a union with all cases. `match(...).exhaustive()`
 * makes the compiler prove coverage, and a `default` case would hide a new member. Report only:
 * the match has to be built from what the cases mean.
 */
export const preferMatchOverSwitch = defineRule({
  create(context) {
    return {
      SwitchStatement(node) {
        context.report({ messageId: "preferMatch", node });
      }
    };
  },
  meta: {
    docs: {
      description:
        "Use ts-pattern `match` with `.exhaustive()` instead of `switch`, or a Record lookup for fixed values."
    },
    messages: {
      preferMatch:
        "Use ts-pattern `match(...)` with `.exhaustive()` instead of `switch`, or a Record lookup when each case maps to a fixed value (conditional-code skill)."
    },
    schema: [],
    type: "suggestion"
  }
});
