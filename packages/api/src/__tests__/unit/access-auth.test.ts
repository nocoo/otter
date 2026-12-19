import { beforeEach, describe, expect, it, vi } from "bun:test";

import { Hono } from "hono";

const verifyMock = vi.fn<(jwt: string, jwks: unknown, opts: unknown) => Promise<unknown>>();
const createJwksMock = vi.fn<(url: URL) => string>(() => "fake-jwks");

vi.mock("jose", () => ({
  createRemoteJWKSet: (url: URL) => createJwksMock(url),
  jwtVerify: (jwt: string, jwks: unknown, opts: unknown) => verifyMock(jwt, jwks, opts),
}));

import type { AppEnv } from "../../lib/app-env";
import { accessAuth } from "../../middleware/access-auth";

function makeApp(env?: Record<string, string>) {
  const app = new Hono<AppEnv>();
  app.use("*", accessAuth);
  app.get("/api/live", (c) => c.text("live"));
  app.get("/api/me", (c) =>
    c.json({
      auth: c.get("accessAuthenticated") ?? false,
      email: c.get("accessEmail") ?? null,
    }),
  );
  return {
    fetch: (req: Request) => app.fetch(req, env ?? {}),
  };
}

describe("accessAuth", () => {
  beforeEach(() => {
    verifyMock.mockReset();
    createJwksMock.mockClear();
  });

  it("passes through public /api/live without auth", async () => {
    const app = makeApp();
    const r = await app.fetch(new Request("https://prod.example.com/api/live"));
    expect(r.status).toBe(200);
  });

  it("does not bypass authentication on localhost", async () => {
    const app = makeApp({
      CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      CF_ACCESS_AUD: "aud",
    });
    const r = await app.fetch(
      new Request("http://localhost:7020/api/me", { headers: { host: "localhost:7020" } }),
    );
    expect(r.status).toBe(401);
  });

  it("on localhost WITH bearer, doesn't auto-auth (lets apiKeyAuth handle)", async () => {
    const app = makeApp();
    const r = await app.fetch(
      new Request("http://localhost/api/me", {
        headers: { host: "localhost", Authorization: "Bearer xx" },
      }),
    );
    const json = (await r.json()) as { auth: boolean };
    expect(json.auth).toBe(false);
  });

  it("returns 500 when env vars missing (fail-closed)", async () => {
    const app = makeApp();
    const r = await app.fetch(
      new Request("https://prod.example.com/api/me", {
        headers: { host: "prod.example.com" },
      }),
    );
    expect(r.status).toBe(500);
    const json = (await r.json()) as { error: string };
    expect(json.error).toMatch(/not configured/i);
  });

  it("returns 500 when only CF_ACCESS_TEAM_DOMAIN set (missing AUD)", async () => {
    const app = makeApp({ CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com" });
    const r = await app.fetch(
      new Request("https://prod.example.com/api/me", {
        headers: { host: "prod.example.com", "Cf-Access-Jwt-Assertion": "jwt" },
      }),
    );
    expect(r.status).toBe(500);
  });

  it("returns 500 when c.env is undefined (fail-closed)", async () => {
    const app = new Hono<AppEnv>();
    app.use("*", accessAuth);
    app.get("/api/me", (c) =>
      c.json({
        auth: c.get("accessAuthenticated") ?? false,
      }),
    );
    // Call fetch with no env argument so c.env is undefined
    const r = await app.fetch(
      new Request("https://prod.example.com/api/me", {
        headers: { host: "prod.example.com", "Cf-Access-Jwt-Assertion": "jwt" },
      }),
    );
    expect(r.status).toBe(500);
  });

  it("returns 401 when no Cf-Access-Jwt-Assertion header on edge (fail-closed)", async () => {
    const app = makeApp({
      CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      CF_ACCESS_AUD: "aud-123",
    });
    const r = await app.fetch(
      new Request("https://prod.example.com/api/me", {
        headers: { host: "prod.example.com" },
      }),
    );
    expect(r.status).toBe(401);
    const json = (await r.json()) as { error: string };
    expect(json.error).toMatch(/missing access jwt/i);
  });

  it("falls through to apiKeyAuth when no JWT but Bearer header present (CLI/surety)", async () => {
    const app = makeApp({
      CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      CF_ACCESS_AUD: "aud-123",
    });
    const r = await app.fetch(
      new Request("https://otter.workers.dev/api/me", {
        headers: { host: "otter.workers.dev", Authorization: "Bearer otk_xx" },
      }),
    );
    const json = (await r.json()) as { auth: boolean };
    // accessAuth must NOT stamp accessAuthenticated; apiKeyAuth (not mounted here)
    // is responsible for verifying the Bearer token.
    expect(json.auth).toBe(false);
  });

  it("verifies JWT and sets email on success", async () => {
    verifyMock.mockResolvedValueOnce({ payload: { email: "u@example.com" } });
    const app = makeApp({
      CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      CF_ACCESS_AUD: "aud-123",
    });
    const r = await app.fetch(
      new Request("https://prod.example.com/api/me", {
        headers: {
          host: "prod.example.com",
          "Cf-Access-Jwt-Assertion": "jwt-token",
        },
      }),
    );
    const json = (await r.json()) as { auth: boolean; email: string };
    expect(json.auth).toBe(true);
    expect(json.email).toBe("u@example.com");
    expect(verifyMock).toHaveBeenCalledWith("jwt-token", "fake-jwks", {
      issuer: "https://team.cloudflareaccess.com",
      audience: "aud-123",
    });
  });

  it("returns 403 when JWT verification throws (fail-closed)", async () => {
    verifyMock.mockRejectedValueOnce(new Error("bad sig"));
    const app = makeApp({
      CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      CF_ACCESS_AUD: "aud-123",
    });
    const r = await app.fetch(
      new Request("https://prod.example.com/api/me", {
        headers: { host: "prod.example.com", "Cf-Access-Jwt-Assertion": "bad" },
      }),
    );
    expect(r.status).toBe(403);
    const json = (await r.json()) as { error: string };
    expect(json.error).toMatch(/invalid access jwt/i);
  });

  it("ignores obsolete E2E authentication bypass flags", async () => {
    const app = makeApp({
      ENVIRONMENT: "test",
      E2E_SKIP_AUTH: "true",
      DEV_USER_EMAIL: "e2e@test.local",
      CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      CF_ACCESS_AUD: "aud",
    });
    const r = await app.fetch(
      new Request("http://localhost/api/me", { headers: { host: "localhost" } }),
    );
    expect(r.status).toBe(401);
  });

  it("E2E_SKIP_AUTH does NOT bypass in production", async () => {
    const app = makeApp({
      ENVIRONMENT: "production",
      E2E_SKIP_AUTH: "true",
      DEV_USER_EMAIL: "e2e@test.local",
      CF_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
      CF_ACCESS_AUD: "aud-123",
    });
    const r = await app.fetch(
      new Request("https://otter.hexly.ai/api/me", {
        headers: { host: "otter.hexly.ai" },
      }),
    );
    // No JWT header → fail-closed 401
    expect(r.status).toBe(401);
  });

  it("E2E_SKIP_AUTH with Bearer header does not auto-stamp (lets apiKeyAuth verify)", async () => {
    const app = makeApp({
      ENVIRONMENT: "test",
      E2E_SKIP_AUTH: "true",
      DEV_USER_EMAIL: "e2e@test.local",
    });
    const r = await app.fetch(
      new Request("https://otter-test.workers.dev/api/me", {
        headers: { host: "otter-test.workers.dev", Authorization: "Bearer otk_something" },
      }),
    );
    const json = (await r.json()) as { auth: boolean };
    // accessAuth does NOT set accessAuthenticated — apiKeyAuth will handle the token
    expect(json.auth).toBe(false);
  });
});
