import { failureStatuses } from "@thresholdkit/routes";
import { nook, ok } from "@thresholdkit/utilities";
import { expectTypeOf } from "vite-plus/test";
import { z } from "zod";

import { actionClasses } from "../composition/actionClasses";
import { defineAction } from "../composition/defineAction";
import { type CodeOf, defineErrors } from "./defineErrors";

const pageErrors = defineErrors({
  archived: { code: "page_archived", status: failureStatuses.conflict, summary: "The page is archived." },
  gone: { code: "page_gone", status: failureStatuses.gone, summary: "The page was removed." }
});

// The codes stay exact, in the set and in what it lists. `all` is not one of them.
expectTypeOf<CodeOf<typeof pageErrors>>().toEqualTypeOf<"page_archived" | "page_gone">();
expectTypeOf(pageErrors.all()[0]!.code).toEqualTypeOf<"page_archived" | "page_gone">();

// An action that lists the whole set may return each of its codes, and `invalid_input`.
export const read = defineAction({
  class: actionClasses.read,
  errors: pageErrors.all(),
  input: z.strictObject({ title: z.string() }),
  output: z.object({}),
  policy: { list: true },
  run: async ({ input }) => {
    if (input.title === "old") {
      return nook({ code: pageErrors.archived.code });
    }

    return input.title === "lost" ? nook({ code: pageErrors.gone.code }) : ok({ output: {} });
  },
  summary: "Reads a page."
});
