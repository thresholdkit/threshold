import { describe, expect, it } from "vite-plus/test";

import { catalogOperations } from "./catalogOperations";
import { documentedSchemaProblems, schemaSides } from "./documentedSchema.testUtils";

const { query: versionQuery } = catalogOperations.read;

describe("the catalog routes", () => {
  it.each([
    { parsed: {}, query: {} },
    { parsed: { version: 3 }, query: { version: "3" } },
    { parsed: { version: 1000 }, query: { version: "1e3" } }
  ])("reads $query as $parsed", ({ parsed, query }) => {
    expect(versionQuery.parse(query)).toStrictEqual(parsed);
  });

  it.each([
    { version: "" },
    { version: "0" },
    { version: "-1" },
    { version: "1.5" },
    { version: "99999999999999999999" },
    { version: "latest" }
  ])("refuses the version $version", ({ version }) => {
    expect(versionQuery.safeParse({ version }).success).toBe(false);
  });

  // No composition declares them, so its checks do not see them.
  it("have schemas that an API document can show, with examples that fit", () => {
    const problems = Object.values(catalogOperations).flatMap((route) => [
      ...("query" in route ? documentedSchemaProblems({ schema: route.query, side: schemaSides.request }) : []),
      ...("body" in route ? documentedSchemaProblems({ schema: route.body, side: schemaSides.request }) : []),
      ...documentedSchemaProblems({
        schema: "line" in route ? route.line : route.response,
        side: schemaSides.answer
      })
    ]);

    expect(problems).toStrictEqual([]);
  });
});
