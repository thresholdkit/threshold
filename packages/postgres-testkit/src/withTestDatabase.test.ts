import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { withTestDatabase } from "./withTestDatabase";

type Listener = (...args: unknown[]) => void;

const fakes = vi.hoisted(() => ({
  destroyError: undefined as Error | undefined,
  dropError: undefined as Error | undefined,
  dropExecute: vi.fn(async () => {
    fakes.order.push("drop");
    if (fakes.dropError !== undefined) {
      throw fakes.dropError;
    }
  }),
  emit: (event: string, ...args: unknown[]) => {
    fakes.listeners.get(event)?.forEach((listener) => listener(...args));
  },
  instances: [] as { destroy: () => Promise<void> }[],
  listeners: new Map<string, Listener[]>(),
  order: [] as string[]
}));

vi.mock("kysely", () => ({
  Kysely: class {
    constructor() {
      fakes.instances.push(this);
    }
    destroy = vi.fn(async () => {
      if (fakes.instances.indexOf(this) === 1 && fakes.destroyError !== undefined) {
        throw fakes.destroyError;
      }
    });
  },
  PostgresDialect: class {}
}));

vi.mock("pg", () => ({
  Pool: class {
    on = vi.fn((event: string, listener: Listener) => {
      fakes.listeners.set(event, [...(fakes.listeners.get(event) ?? []), listener]);
    });
  }
}));

vi.mock("./expressions/createDatabase", () => ({ createDatabase: () => ({ execute: vi.fn(async () => undefined) }) }));
vi.mock("./expressions/dropDatabase", () => ({ dropDatabase: () => ({ execute: fakes.dropExecute }) }));

// Mirrors pg-pool: release() emits "release" synchronously, a release with an error also emits "remove", and a second
// release throws.
const createFakeClient = () => {
  let released = false;
  const client = {
    release: vi.fn((error?: boolean) => {
      if (released) {
        throw new Error("Release called on client which has already been released to the pool.");
      }
      released = true;
      fakes.emit("release", error, client);
      if (error === true) {
        fakes.order.push("release");
        fakes.emit("remove", client);
      }
    })
  };

  return client;
};

describe("withTestDatabase", () => {
  beforeEach(() => {
    fakes.destroyError = undefined;
    fakes.dropError = undefined;
    fakes.instances.length = 0;
    fakes.listeners.clear();
    fakes.order.length = 0;
    fakes.dropExecute.mockClear();
    vi.stubEnv("INTEGRATION_POSTGRES_HOST", "db.test");
    vi.stubEnv("INTEGRATION_POSTGRES_PORT", "5433");
    vi.stubEnv("INTEGRATION_POSTGRES_USER", "fixture");
    vi.stubEnv("INTEGRATION_POSTGRES_PASSWORD", "fixture");
  });

  it("drops the database after the work resolves", async () => {
    const result = await withTestDatabase(async () => "done");

    expect(result).toBe("done");
    expect(fakes.dropExecute).toHaveBeenCalledOnce();
  });

  it("drops the database when the work throws", async () => {
    await expect(
      withTestDatabase(async () => {
        throw new Error("work failed");
      })
    ).rejects.toThrow("work failed");
    expect(fakes.dropExecute).toHaveBeenCalledOnce();
  });

  it("drops the database when destroying the handle throws", async () => {
    fakes.destroyError = new Error("destroy failed");

    await expect(withTestDatabase(async () => "done")).rejects.toThrow("destroy failed");
    expect(fakes.dropExecute).toHaveBeenCalledOnce();
  });

  it("keeps the work's error when destroying the handle also fails", async () => {
    fakes.destroyError = new Error("destroy failed");

    await expect(
      withTestDatabase(async () => {
        throw new Error("work failed");
      })
    ).rejects.toThrow("work failed");
    expect(fakes.dropExecute).toHaveBeenCalledOnce();
  });

  it("keeps the work's error when dropping the database also fails", async () => {
    fakes.dropError = new Error("drop failed");

    await expect(
      withTestDatabase(async () => {
        throw new Error("work failed");
      })
    ).rejects.toThrow("work failed");
  });

  it("releases a leaked client with true before dropping the database", async () => {
    const client = createFakeClient();

    await expect(
      withTestDatabase(async () => {
        fakes.emit("acquire", client);
        return "done";
      })
    ).rejects.toThrow("The work left 1 connection(s) checked out");
    expect(fakes.order).toStrictEqual(["release", "drop"]);
  });

  it("accepts a late release of a leaked client", async () => {
    const client = createFakeClient();

    await expect(
      withTestDatabase(async () => {
        fakes.emit("acquire", client);
        return "done";
      })
    ).rejects.toThrow("The work left 1 connection(s) checked out");
    expect(() => client.release()).not.toThrow();
  });

  it("does not release a client that the work returned", async () => {
    const client = createFakeClient();

    const result = await withTestDatabase(async () => {
      fakes.emit("acquire", client);
      fakes.emit("release", undefined, client);
      return "done";
    });

    expect(result).toBe("done");
    expect(client.release).not.toHaveBeenCalled();
    expect(fakes.dropExecute).toHaveBeenCalledOnce();
  });

  it("fails a passing work that leaves two clients checked out", async () => {
    await expect(
      withTestDatabase(async () => {
        fakes.emit("acquire", createFakeClient());
        fakes.emit("acquire", createFakeClient());
        return "done";
      })
    ).rejects.toThrow("The work left 2 connection(s) checked out");
    expect(fakes.dropExecute).toHaveBeenCalledOnce();
  });

  it("rejects with the work's own error when a client is also left checked out", async () => {
    const client = createFakeClient();

    await expect(
      withTestDatabase(async () => {
        fakes.emit("acquire", client);
        throw new Error("work failed");
      })
    ).rejects.toThrow("work failed");
    expect(fakes.order).toStrictEqual(["release", "drop"]);
  });
});
