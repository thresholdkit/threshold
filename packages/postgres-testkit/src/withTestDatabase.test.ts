import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { withTestDatabase } from "./withTestDatabase";

const fakes = vi.hoisted(() => ({
  destroyError: undefined as Error | undefined,
  dropExecute: vi.fn(async () => undefined),
  instances: [] as { destroy: () => Promise<void> }[]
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
    on = vi.fn();
  }
}));

vi.mock("./expressions/createDatabase", () => ({ createDatabase: () => ({ execute: vi.fn(async () => undefined) }) }));
vi.mock("./expressions/dropDatabase", () => ({ dropDatabase: () => ({ execute: fakes.dropExecute }) }));

describe("withTestDatabase", () => {
  beforeEach(() => {
    fakes.destroyError = undefined;
    fakes.instances.length = 0;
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
});
