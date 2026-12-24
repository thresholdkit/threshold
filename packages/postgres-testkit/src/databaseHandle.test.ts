import { describe, expect, it, vi } from "vite-plus/test";

import { withDatabaseHandle } from "./databaseHandle";

// Never dialled: neither the work nor the cleanup sends a query through the handle.
const connection = { database: "library", host: "localhost", password: "", port: 5432, user: "librarian" };

describe("withDatabaseHandle", () => {
  it("rejects with the work's error and warns about a cleanup that failed too", async () => {
    const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);

    await expect(
      withDatabaseHandle({
        cleanup: () => Promise.reject(new Error("cleanup failed")),
        connection,
        work: () => Promise.reject(new Error("work failed"))
      })
    ).rejects.toThrow("work failed");
    expect(warned).toHaveBeenCalledWith("The cleanup after a failed test failed too: Error: cleanup failed");
    warned.mockRestore();
  });
});
