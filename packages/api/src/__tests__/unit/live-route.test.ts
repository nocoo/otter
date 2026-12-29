import { beforeEach, describe, expect, it, spyOn, vi } from "bun:test";

import { Hono } from "hono";

interface LiveBody {
  status: string;
  version: string;
  latencyMs: number;
  checks: Record<string, "ok" | "error">;
  system: {
    version: string;
    uptime: number;
    env: string;
  };
}

vi.mock("../../lib/cf/d1", () => ({
  queryFirst: vi.fn(),
}));

vi.mock("../../lib/version", () => ({
  APP_VERSION: "2.0.0",
}));

import { createApp } from "../../app";
import { queryFirst } from "../../lib/cf/d1";
import { createLiveRoute } from "../../routes/live";
import { createMockDriver } from "./_mock-driver";

const app = createApp();
const mockQueryFirst = vi.mocked(queryFirst);

describe("GET /v1/live & createLiveRoute", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 200 with required headers and no success logs when D1 is reachable", async () => {
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const infoSpy = spyOn(console, "info").mockImplementation(() => {});
    try {
      mockQueryFirst.mockResolvedValue({ ok: 1 });

      const res = await app.request("/v1/live");
      const body = (await res.json()) as LiveBody;

      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(body.status).toBe("ok");
      expect(body.version).toBe("2.0.0");
      expect(body.checks).toEqual({ db: "ok" });
      expect(typeof body.latencyMs).toBe("number");
      expect(body.system.version).toBe("2.0.0");
      expect(body.system).not.toHaveProperty("node");
      expect(typeof body.system.uptime).toBe("number");
      expect(typeof body.system.env).toBe("string");
      expect(logSpy).not.toHaveBeenCalled();
      expect(infoSpy).not.toHaveBeenCalled();
      expect(mockQueryFirst).toHaveBeenCalledWith("SELECT 1 AS ok");
    } finally {
      logSpy.mockRestore();
      infoSpy.mockRestore();
    }
  });

  it("falls back to 'development' env label when NODE_ENV is unset", async () => {
    mockQueryFirst.mockResolvedValue({ ok: 1 });
    const original = process.env.NODE_ENV;
    delete process.env.NODE_ENV;
    try {
      const res = await app.request("/v1/live");
      const body = (await res.json()) as LiveBody;
      expect(body.system.env).toBe("development");
    } finally {
      if (original !== undefined) process.env.NODE_ENV = original;
    }
  });

  it("returns 503 down when D1 returns null or unexpected result", async () => {
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      mockQueryFirst.mockResolvedValue(null);
      const res = await app.request("/v1/live");
      const body = (await res.json()) as LiveBody;
      expect(res.status).toBe(503);
      expect(body.status).toBe("down");
      expect(body.checks).toEqual({ db: "error" });
      expect(errSpy).toHaveBeenCalledWith("live_check_db_failed", "unexpected_result");
    } finally {
      errSpy.mockRestore();
    }
  });

  it("returns 503 down without leaking raw error when D1 fails", async () => {
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      mockQueryFirst.mockRejectedValue(new Error("D1 API error (500): secret timeout"));

      const res = await app.request("/v1/live");
      const body = (await res.json()) as LiveBody;

      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
      expect(body.status).toBe("down");
      expect(body.version).toBe("2.0.0");
      expect(body.checks).toEqual({ db: "error" });
      expect(JSON.stringify(body)).not.toContain("secret timeout");
      expect(errSpy).toHaveBeenCalledWith(
        "live_check_db_failed",
        "D1 API error (500): secret timeout",
      );
    } finally {
      errSpy.mockRestore();
    }
  });

  it("handles non-Error throws without leaking detail", async () => {
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      mockQueryFirst.mockRejectedValue("network failure");
      const res = await app.request("/v1/live");
      const body = (await res.json()) as LiveBody;
      expect(res.status).toBe(503);
      expect(body.status).toBe("down");
      expect(JSON.stringify(body)).not.toContain("network failure");
      expect(errSpy).toHaveBeenCalledWith("live_check_db_failed", "network failure");
    } finally {
      errSpy.mockRestore();
    }
  });

  it("fails closed with 503 when requireBinding is set and driver is missing (no HTTP fallback)", async () => {
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      const workerLive = new Hono();
      workerLive.route(
        "/api/live",
        createLiveRoute({
          getDriver: () => undefined,
          requireBinding: true,
          checkBuckets: () => ({ snapshots: true, icons: true }),
        }),
      );
      const res = await workerLive.request("/api/live");
      const body = (await res.json()) as LiveBody;
      expect(res.status).toBe(503);
      expect(body.status).toBe("down");
      expect(body.checks).toEqual({ db: "error", snapshots: "ok", icons: "ok" });
      expect(mockQueryFirst).not.toHaveBeenCalled();
      expect(errSpy).toHaveBeenCalledWith("live_check_missing_binding", "DB");
    } finally {
      errSpy.mockRestore();
    }
  });

  it("returns 503 when SNAPSHOTS or ICONS R2 bindings are missing", async () => {
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      const { driver } = createMockDriver({
        responses: [{ match: "SELECT 1", rows: [{ ok: 1 }] }],
      });
      const workerLive = new Hono();
      workerLive.route(
        "/api/live",
        createLiveRoute({
          getDriver: () => driver,
          requireBinding: true,
          checkBuckets: () => ({ snapshots: false, icons: false }),
        }),
      );
      const res = await workerLive.request("/api/live");
      const body = (await res.json()) as LiveBody;
      expect(res.status).toBe(503);
      expect(body.status).toBe("down");
      expect(body.checks).toEqual({ db: "ok", snapshots: "error", icons: "error" });
      expect(errSpy).toHaveBeenCalledWith("live_check_missing_binding", "SNAPSHOTS");
      expect(errSpy).toHaveBeenCalledWith("live_check_missing_binding", "ICONS");
    } finally {
      errSpy.mockRestore();
    }
  });

  it("returns 503 when D1 probe exceeds shared deadline", async () => {
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      const slowDriver = {
        query: async () => [],
        queryFirst: () => new Promise<null>(() => {}),
        execute: async () => ({ changes: 0, lastRowId: null }),
        batch: async () => {},
      };
      const workerLive = new Hono();
      workerLive.route(
        "/api/live",
        createLiveRoute({
          getDriver: () => slowDriver,
          requireBinding: true,
          timeoutMs: 20,
        }),
      );
      const res = await workerLive.request("/api/live");
      expect(res.status).toBe(503);
      expect(errSpy).toHaveBeenCalledWith("live_check_db_failed", "live_timeout");

      const zeroLive = new Hono();
      zeroLive.route(
        "/api/live",
        createLiveRoute({
          getDriver: () => slowDriver,
          requireBinding: true,
          timeoutMs: 0,
        }),
      );
      const zeroRes = await zeroLive.request("/api/live");
      expect(zeroRes.status).toBe(503);
    } finally {
      errSpy.mockRestore();
    }
  });
});
