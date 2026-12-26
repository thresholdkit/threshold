import { failureStatuses, systemStatuses } from "@thresholdkit/routes";
import { describe, expect, it } from "vite-plus/test";

import { defineErrors, defineSystemErrors } from "./defineErrors";

const gone = { code: "page_gone", status: failureStatuses.gone, summary: "The page was removed." } as const;
const archived = { code: "page_archived", status: failureStatuses.conflict, summary: "The page is archived." } as const;

describe("a set of errors", () => {
  it("has each error by its name, and lists them in the order written", () => {
    // Added one by one, because the lint rule that sorts keys would otherwise write them in the order of their names.
    const given = { gone };
    Object.assign(given, { archived });
    const pageErrors = defineErrors(given);

    expect(pageErrors.gone).toStrictEqual(gone);
    expect(pageErrors.all()).toStrictEqual([gone, archived]);
  });

  it("keeps its errors when the caller changes the object it gave or the list it got", () => {
    const given = { gone };
    const pageErrors = defineErrors(given);

    Object.assign(given, { archived });
    (pageErrors.all() as unknown[]).push(archived);

    expect(pageErrors.all()).toStrictEqual([gone]);
  });

  it("is listed the same way for errors of the system", () => {
    const broken = { code: "broken", status: systemStatuses.internalError, summary: "Broken." } as const;

    expect(defineSystemErrors({ broken, gone }).all()).toStrictEqual([broken, gone]);
  });
});
