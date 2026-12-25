import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { withTestDatabase } from "./withTestDatabase";

type Listener = (...args: unknown[]) => void;

const fakes = vi.hoisted(() => ({
  destroyError: undefined as Error | undefined,
  dropError: undefined as Error | undefined,
  dropExecute: vi.fn(async () => {
    if (fakes.dropError !== undefined) {
      throw fakes.dropError;
    }
  }),
  emit: (event: string, ...args: unknown[]) => {
    fakes.listeners.get(event)?.forEach((listener) => listener(...args));
  },
  instances: [] as { destroy: () => Promise<void> }[],
  listeners: new Map<string, Listener[]>()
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

describe("withTestDatabase when closing fails or clients are left", () => {
  beforeEach(() => {
    fakes.destroyError = undefined;
    fakes.dropError = undefined;
    fakes.instances.length = 0;
    fakes.listeners.clear();
    fakes.dropExecute.mockClear();
    vi.stubEnv("INTEGRATION_POSTGRES_HOST", "db.test");
    vi.stubEnv("INTEGRATION_POSTGRES_PORT", "5433");
    vi.stubEnv("INTEGRATION_POSTGRES_USER", "fixture");
    vi.stubEnv("INTEGRATION_POSTGRES_PASSWORD", "fixture");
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

  it("closes every client that the work left checked out, and says how many", async () => {
    const releases = [vi.fn(), vi.fn()];

    await expect(
      withTestDatabase(async () => {
        releases.forEach((release) => fakes.emit("acquire", { release }));
        return "done";
      })
    ).rejects.toThrow("The work left 2 connection(s) checked out");
    expect(releases.map((release) => release.mock.calls)).toStrictEqual([[[true]], [[true]]]);
  });
});
