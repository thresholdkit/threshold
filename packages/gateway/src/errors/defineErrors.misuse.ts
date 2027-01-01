import { failureStatuses } from "@thresholdkit/routes";
// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { nook, ok } from "@thresholdkit/utilities";
import { z } from "zod";

import { actionClasses } from "../composition/actionClasses";
import { defineAction } from "../composition/defineAction";
import { defineErrors, defineSystemErrors, type ErrorDefinition } from "./defineErrors";

const gone = { code: "page_gone", status: failureStatuses.gone, summary: "The page was removed." } as const;
const goneInCamelCase = { code: "pageGone", status: failureStatuses.gone, summary: "The page was removed." } as const;

// @ts-expect-error "all" lists the errors
defineErrors({ all: gone });
// @ts-expect-error "all" lists the errors
defineSystemErrors({ all: gone });
// @ts-expect-error a code that a client sees is snake_case, so "pageGone" is refused
defineErrors({ goneInCamelCase });
// @ts-expect-error a code that a client sees is snake_case, so "pageGone" is refused
defineSystemErrors({ goneInCamelCase });
// @ts-expect-error a code that a client sees is snake_case, so "pageGone" is refused
export const camelDefinition: ErrorDefinition = goneInCamelCase;

export const read = defineAction({
  class: actionClasses.read,
  errors: defineErrors({ gone }).all(),
  input: z.strictObject({}),
  output: z.object({}),
  policy: { list: true },
  // @ts-expect-error a code that the set does not have
  run: async () => (Math.random() > 0 ? nook({ code: "page_archived" }) : ok({ output: {} })),
  summary: "Reads a page."
});
