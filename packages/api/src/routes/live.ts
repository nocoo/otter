import { type Context, Hono } from "hono";

import type { AppEnv } from "../lib/app-env";
import { queryFirst as httpQueryFirst } from "../lib/cf/d1";
import type { DbDriver } from "../lib/db/driver";
import { APP_VERSION } from "../lib/version";

const LIVE_TIMEOUT_MS = 2_000;

export interface LiveRouteOptions {
  getDriver?: () => DbDriver | undefined;
  requireBinding?: boolean;
  checkBuckets?: () => { snapshots: boolean; icons: boolean };
  timeoutMs?: number;
}

// Limits handler wait time against a shared deadline; does not cancel in-flight D1 queries.
async function withDeadline<T>(promise: Promise<T>, deadline: number): Promise<T> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error("live_timeout");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("live_timeout")), remaining);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function handleLive(c: Context, opts: LiveRouteOptions = {}): Promise<Response> {
  const start = Date.now();
  const deadline = start + (opts.timeoutMs ?? LIVE_TIMEOUT_MS);

  const wEnv = (c.env ?? {}) as { ENVIRONMENT?: string };
  const system = {
    version: APP_VERSION,
    uptime: Math.floor(process.uptime()),
    env: wEnv.ENVIRONMENT ?? process.env["NODE_ENV"] ?? "development",
  };

  const checks: {
    db: "ok" | "error";
    snapshots?: "ok" | "error";
    icons?: "ok" | "error";
  } = { db: "error" };
  const driver = opts.getDriver ? opts.getDriver() : (c as Context<AppEnv>).get("driver");

  if (!driver && opts.requireBinding) {
    console.error("live_check_missing_binding", "DB");
  } else {
    try {
      const probe = driver
        ? driver.queryFirst<{ ok?: number }>("SELECT 1 AS ok")
        : httpQueryFirst<{ ok?: number }>("SELECT 1 AS ok");
      const row = await withDeadline(probe, deadline);
      if (row?.ok !== 1) throw new Error("unexpected_result");
      checks.db = "ok";
    } catch (err) {
      console.error("live_check_db_failed", err instanceof Error ? err.message : String(err));
    }
  }

  if (opts.checkBuckets) {
    const buckets = opts.checkBuckets();
    if (!buckets.snapshots) {
      checks.snapshots = "error";
      console.error("live_check_missing_binding", "SNAPSHOTS");
    } else {
      checks.snapshots = "ok";
    }
    if (!buckets.icons) {
      checks.icons = "error";
      console.error("live_check_missing_binding", "ICONS");
    } else {
      checks.icons = "ok";
    }
  }

  const healthy = Object.values(checks).every((v) => v === "ok");
  const body = {
    status: healthy ? "ok" : "down",
    version: APP_VERSION,
    checks,
    system,
    latencyMs: Date.now() - start,
  };

  return new Response(JSON.stringify(body), {
    status: healthy ? 200 : 503,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    },
  });
}

export function createLiveRoute(opts: LiveRouteOptions = {}) {
  const app = new Hono<AppEnv>();
  app.get("/", (c) => handleLive(c, opts));
  return app;
}

export default createLiveRoute();
