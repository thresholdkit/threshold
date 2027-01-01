import { describe, expect, it } from "vite-plus/test";

import { compareDatabases } from "./compareDatabases";

const server = { database: "served", host: "localhost", port: 5432 };

describe("the databases of the two connections", () => {
  it.each([
    { expected: false, maintenance: server, what: "one name at one address" },
    { expected: true, maintenance: { ...server, database: "owned" }, what: "two names at one address" },
    { expected: false, maintenance: { ...server, database: "owned", host: "direct" }, what: "another host" },
    { expected: false, maintenance: { ...server, database: "owned", port: 6432 }, what: "another port" }
  ])("are two: $expected for $what", ({ expected, maintenance }) => {
    expect(compareDatabases({ database: server, maintenance }).isTwoDatabases).toBe(expected);
  });
});
