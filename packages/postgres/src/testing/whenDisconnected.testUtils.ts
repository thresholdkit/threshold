import type { Pool } from "pg";

// Pg-pool resolves end() before the sockets of its clients close, and a forced drop of the database then ends them with
// 57P01, which nothing listens for. Call this before the pool ends, and await it after, ahead of the drop.
export const whenDisconnected = (pool: Pool): Promise<void> => {
  let open = pool.totalCount;

  return open === 0
    ? Promise.resolve()
    : new Promise((resolve) => {
        pool.on("remove", () => {
          open -= 1;

          if (open === 0) {
            resolve();
          }
        });
      });
};
