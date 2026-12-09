import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPrMonitorDatabase } from "./pr-monitor.test-database.ts";

const resources = vi.hoisted(() => ({
  order: [] as string[],
  readFile: vi.fn<() => Promise<string>>(),
  exec: vi.fn<(sql: string) => Promise<void>>(),
  start: vi.fn<() => Promise<void>>(),
  stop: vi.fn<() => Promise<void>>(),
  closeDatabase: vi.fn<() => Promise<void>>(),
  disconnect: vi.fn<() => Promise<void>>(),
  createPrisma: vi.fn<() => { $disconnect: () => Promise<void> }>(),
}));

vi.mock("node:fs/promises", () => ({ readFile: resources.readFile }));
vi.mock("@electric-sql/pglite", () => ({
  PGlite: class {
    exec = resources.exec;
    close = resources.closeDatabase;
  },
}));
vi.mock("@electric-sql/pglite-socket", () => ({
  PGLiteSocketServer: class {
    start = resources.start;
    stop = resources.stop;
    getServerConn() {
      return "127.0.0.1:1234";
    }
  },
}));
vi.mock("@reviewrouter/platform-db", () => ({
  createPrismaClient: resources.createPrisma,
}));

beforeEach(() => {
  vi.resetAllMocks();
  resources.order.length = 0;
  resources.readFile.mockResolvedValue("TEST migration");
  resources.exec.mockResolvedValue(undefined);
  resources.start.mockResolvedValue(undefined);
  resources.createPrisma.mockReturnValue({
    $disconnect: resources.disconnect,
  });
  resources.disconnect.mockImplementation(async () => {
    resources.order.push("prisma");
  });
  resources.stop.mockImplementation(async () => {
    resources.order.push("socket");
  });
  resources.closeDatabase.mockImplementation(async () => {
    resources.order.push("database");
  });
});

describe("PR Monitor disposable database cleanup", () => {
  it("waits for Prisma before closing the socket and database", async () => {
    const fixture = await createPrMonitorDatabase();
    let release!: () => void;
    const disconnected = new Promise<void>((resolve) => {
      release = resolve;
    });
    resources.disconnect.mockImplementationOnce(() => {
      resources.order.push("prisma");
      return disconnected;
    });
    const pending = fixture.close();
    try {
      expect(resources.order).toEqual(["prisma"]);
      expect(resources.stop).not.toHaveBeenCalled();
      expect(resources.closeDatabase).not.toHaveBeenCalled();
    } finally {
      release();
    }
    await expect(pending).resolves.toBeUndefined();
    expect(resources.order).toEqual(["prisma", "socket", "database"]);
  });

  it("closes the socket and database after disconnect fails and preserves that first error", async () => {
    const fixture = await createPrMonitorDatabase();
    const primary = new Error("TEST disconnect failure");
    resources.disconnect.mockImplementationOnce(async () => {
      resources.order.push("prisma");
      throw primary;
    });
    resources.stop.mockImplementationOnce(async () => {
      resources.order.push("socket");
      throw new Error("TEST secondary socket failure");
    });
    await expect(fixture.close()).rejects.toBe(primary);
    expect(resources.order).toEqual(["prisma", "socket", "database"]);
    expect(resources.closeDatabase).toHaveBeenCalledOnce();
  });

  it("closes the database after the socket fails and preserves the socket error", async () => {
    const fixture = await createPrMonitorDatabase();
    const primary = new Error("TEST socket failure");
    resources.stop.mockImplementationOnce(async () => {
      resources.order.push("socket");
      throw primary;
    });
    resources.closeDatabase.mockImplementationOnce(async () => {
      resources.order.push("database");
      throw new Error("TEST secondary database failure");
    });
    await expect(fixture.close()).rejects.toBe(primary);
    expect(resources.order).toEqual(["prisma", "socket", "database"]);
  });

  it("preserves a setup failure while attempting both cleanup resources", async () => {
    const primary = new Error("TEST migration failure");
    resources.exec.mockRejectedValueOnce(primary);
    resources.stop.mockImplementationOnce(async () => {
      resources.order.push("socket");
      throw new Error("TEST secondary socket failure");
    });
    resources.closeDatabase.mockImplementationOnce(async () => {
      resources.order.push("database");
      throw new Error("TEST secondary database failure");
    });
    await expect(createPrMonitorDatabase()).rejects.toBe(primary);
    expect(resources.order).toEqual(["socket", "database"]);
    expect(resources.createPrisma).not.toHaveBeenCalled();
    expect(resources.disconnect).not.toHaveBeenCalled();
  });
});
