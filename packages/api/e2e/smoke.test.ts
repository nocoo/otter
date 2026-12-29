/**
 * L2 smoke tests — boot local cf dev server (mode=test) via globalSetup
 * and hit the running server over real HTTP. No mocks, no in-memory shims.
 *
 * The server is started once for the entire L2 run; this file only verifies
 * the public endpoints that don't require auth state to exist in D1.
 */

import { beforeAll, describe, expect, it } from "bun:test";

const baseUrl = (() => {
  const u = process.env.OTTER_L2_BASE_URL;
  if (!u) throw new Error("OTTER_L2_BASE_URL not set — globalSetup didn't run");
  return u;
})();

describe("L2 smoke", () => {
  beforeAll(() => {
    // base URL captured at module load; sanity-check it points at loopback.
    expect(baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it("GET /api/live returns 200 with status=ok and version", async () => {
    const res = await fetch(`${baseUrl}/api/live`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const body = (await res.json()) as {
      status: string;
      checks: { db: string; snapshots: string; icons: string };
      system: { version: string; env: string };
    };
    expect(body.status).toBe("ok");
    expect(body.checks).toEqual({ db: "ok", snapshots: "ok", icons: "ok" });
    expect(body.system.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(body.system.env).toBe("test");
  });

  it("GET /api/me verifies the isolated fixture token", async () => {
    const res = await fetch(`${baseUrl}/api/me`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      email: string | null;
      authenticated: boolean;
    };
    expect(body.authenticated).toBe(true);
    expect(body.email).toBe(process.env.OTTER_L2_EMAIL);
  });

  it("GET /api/profile uses the verified fixture identity and rejects a bogus token", async () => {
    const res = await fetch(`${baseUrl}/api/profile?email=other@example.com`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ avatar: null });
    expect(res.headers.get("cache-control")).toBe("no-store");
    const invalid = await fetch(`${baseUrl}/api/profile`, {
      headers: { Authorization: "Bearer otk_invalid" },
    });
    expect(invalid.status).toBe(403);
  });

  it("GET /health (legacy public probe) returns 200", async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
  });

  it("unknown /api/* returns 404 (router fall-through, not crash)", async () => {
    const res = await fetch(`${baseUrl}/api/__no_such_route__`);
    expect(res.status).toBe(404);
  });

  it("rejects bogus Bearer token with 403", async () => {
    // Force apiKeyAuth path by sending a Bearer header — accessAuth localhost
    // bypass only kicks in WITHOUT a Bearer header. apiKeyAuth then verifies
    // the token against api_tokens and returns 403 for unknown tokens before
    // the route runs.
    const res = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: "Bearer otk_definitely_not_real" },
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/invalid api key/i);
  });
});
