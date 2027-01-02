import { describe, expect, it } from "vite-plus/test";

import { findPending } from "./findPending";

const fileOf = (name: string) => ({ checksum: `sum of ${name}`, file: `/migrations/${name}.ts`, name });
const appliedOf = (name: string, catalogVersion: number) => ({ catalogVersion, checksum: `sum of ${name}`, name });

const ledger = [appliedOf("1_a", 1), appliedOf("3_c", 2)];
const restore = "Restore each file under its name.";

describe("the pending migrations", () => {
  it.each([
    { files: [], head: null, ledger: [], name: "none without files", pending: [] },
    { files: ["1_a", "2_b"], head: null, ledger: [], name: "all on a new server", pending: ["1_a", "2_b"] },
    { files: ["1_a", "3_c"], head: 2, ledger, name: "none when all are applied", pending: [] },
    { files: ["1_a", "3_c", "4_d"], head: 2, ledger, name: "those after the applied ones", pending: ["4_d"] }
  ])("are $name", ({ files, head, ledger: applied, pending }) => {
    expect(findPending({ files: files.map(fileOf), ledger: applied })).toStrictEqual({
      head,
      ok: true,
      pending: pending.map(fileOf)
    });
  });

  it.each([
    {
      code: "migration_missing",
      files: [fileOf("1_a")],
      message: `Applied on the server, but without a file here: 3_c. ${restore}`,
      name: "an applied file that is gone"
    },
    {
      code: "migration_missing",
      files: [fileOf("1_a"), fileOf("2_renamed")],
      message: `Applied on the server, but without a file here: 3_c. ${restore}`,
      name: "a renamed applied file, which is also out of order"
    },
    {
      code: "migration_missing",
      files: [],
      message: `Applied on the server, but without a file here: 1_a, 3_c. ${restore}`,
      name: "an empty folder on a server with migrations"
    },
    {
      code: "checksum_mismatch",
      files: [{ ...fileOf("1_a"), checksum: "edited" }, fileOf("3_c")],
      message:
        "Changed after it was applied: 1_a. Restore the applied content, and write the change as a new migration.",
      name: "a changed applied file"
    },
    {
      code: "out_of_order",
      files: [fileOf("1_a"), fileOf("2_b"), fileOf("3_c")],
      message: "Not applied, but named before the applied 3_c: 2_b. Create it again with a later name.",
      name: "a pending file named before an applied one"
    }
  ])("are refused for $name", ({ code, files, message }) => {
    expect(findPending({ files, ledger })).toMatchObject({ failure: { code, message }, ok: false });
  });

  it("names at most five files", () => {
    const applied = ["1_a", "2_b", "3_c", "4_d", "5_e", "6_f", "7_g"].map((name, index) => appliedOf(name, index + 1));

    expect(findPending({ files: [], ledger: applied })).toMatchObject({
      failure: {
        message: `Applied on the server, but without a file here: 1_a, 2_b, 3_c, 4_d, 5_e and 2 more. ${restore}`
      }
    });
  });
});
