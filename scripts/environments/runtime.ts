import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { generateRawToken, hashToken } from "../../packages/api/src/lib/api-token-repo";
import { demoSnapshots, FIXTURE_VERSION } from "./fixtures";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const STATE_ROOT = join(ROOT, "apps/api/.cloudflare/environments");
const API_DIR = join(ROOT, "apps/api");
const CF_BIN = join(ROOT, "node_modules/.bin/cf");
export type Mode = "demo" | "e2e" | "prod";
export function isMode(value: unknown): value is Mode {
  return value === "demo" || value === "e2e" || value === "prod";
}

export function isolatedEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    CI: "true",
    CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false",
    CLOUDFLARE_INCLUDE_PROCESS_ENV: "false",
    OTTER_AUTOMATED_E2E: "true",
    ...extra,
  };
}

const PROD_CREDENTIAL =
  /^(CF_(API_TOKEN|API_KEY|ACCOUNT_ID|D1_API_TOKEN|D1_DATABASE_ID)|CLOUDFLARE_(API_TOKEN|API_KEY|ACCOUNT_ID)|CF_ACCESS_CLIENT_(ID|SECRET)|OTTER_DEV_API_TOKEN)$/;
export function assertTestCredentials(source = process.env): void {
  const found = Object.keys(source).filter((name) => source[name] && PROD_CREDENTIAL.test(name));
  if (found.length) throw new Error(`E2E refuses production credentials: ${found.join(", ")}`);
}

export async function availablePort(): Promise<number> {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No local port allocated");
  await new Promise<void>((done, reject) =>
    server.close((error) => (error ? reject(error) : done())),
  );
  return address.port;
}

export async function runCf(
  args: string[],
  cwd: string,
  extraEnv: Record<string, string> = {},
): Promise<string> {
  const child = spawn(CF_BIN, args, {
    cwd,
    env: isolatedEnv(extraEnv),
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let diagnostic = "";
  child.stdout.on("data", (data) => {
    output += String(data);
  });
  child.stderr.on("data", (data) => {
    diagnostic = (diagnostic + String(data)).slice(-6000);
  });
  const timer = setTimeout(() => {
    if (child.pid) process.kill(-child.pid, "SIGKILL");
  }, 90_000);
  try {
    const [code] = await once(child, "exit");
    if (code !== 0)
      throw new Error(`Local cf CLI failed (${code}): ${diagnostic} ${output.slice(-2000)}`);
    return output;
  } finally {
    clearTimeout(timer);
  }
}

type Owner = {
  version: 1;
  id: string;
  mode: "demo" | "e2e";
  initialized: boolean;
  fixtureVersion: number;
};
export type OwnedState = { path: string; owner: Owner };
export async function validateOwned(state: OwnedState): Promise<void> {
  const root = await realpath(STATE_ROOT);
  const path = await realpath(state.path);
  if (
    root !== STATE_ROOT ||
    path !== state.path ||
    dirname(path) !== root ||
    (await lstat(path)).isSymbolicLink()
  )
    throw new Error("Refusing foreign or symlinked environment path");
  const owner = JSON.parse(await readFile(join(path, "owner.json"), "utf8")) as Owner;
  if (JSON.stringify(owner) !== JSON.stringify(state.owner))
    throw new Error("Environment ownership mismatch");
}

async function createOwned(mode: "demo" | "e2e"): Promise<OwnedState> {
  await mkdir(STATE_ROOT, { recursive: true, mode: 0o700 });
  if ((await realpath(STATE_ROOT)) !== STATE_ROOT)
    throw new Error("Environment root must not be symlinked");
  const path = mode === "demo" ? join(STATE_ROOT, "demo") : await mkdtemp(join(STATE_ROOT, "e2e-"));
  if (mode === "demo" && existsSync(path)) {
    const owner = JSON.parse(await readFile(join(path, "owner.json"), "utf8")) as Owner;
    if (owner.version !== 1 || owner.mode !== mode || !owner.id)
      throw new Error("Invalid Demo owner");
    const state = { path, owner };
    await validateOwned(state);
    return state;
  }
  await mkdir(path, { recursive: true, mode: 0o700 });
  const owner: Owner = {
    version: 1,
    id: randomUUID(),
    mode,
    initialized: false,
    fixtureVersion: 0,
  };
  await writeFile(join(path, "owner.json"), JSON.stringify(owner), { flag: "wx", mode: 0o600 });
  return { path, owner };
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  if (child.pid) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  } else {
    child.kill("SIGTERM");
  }
  const timer = setTimeout(() => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        /* Process already exited. */
      }
    }
  }, 5000);
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}

type RawD1Statement = {
  results?: {
    columns?: string[];
    rows?: unknown[][];
  };
};

function parseRawD1Output(output: string): Array<{ results: Array<Record<string, unknown>> }> {
  const start = output.indexOf("[");
  if (start === -1) return [];
  const parsed = JSON.parse(output.slice(start)) as RawD1Statement[];
  return parsed.map((entry) => {
    const columns = entry.results?.columns ?? [];
    const rows = entry.results?.rows ?? [];
    return {
      results: rows.map((row) =>
        Object.fromEntries(columns.map((column, index) => [column, row[index]])),
      ),
    };
  });
}

export async function startLocalRuntime(
  mode: "demo" | "e2e",
  options: { port?: number; catalog?: "demo" | "empty"; automated?: boolean; reset?: boolean } = {},
) {
  if (options.automated) assertTestCredentials();
  const state = await createOwned(mode);
  await validateOwned(state);
  if (state.owner.initialized && !state.owner.fixtureVersion && !options.reset)
    throw new Error("Demo seed incomplete; explicitly reset owned Demo");
  const lock = join(state.path, "active.lock");
  await writeFile(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  const persist = join(state.path, "storage");
  const instanceId = randomUUID();
  const email = mode === "demo" ? "demo@otter.test" : `e2e-${instanceId}@otter.test`;
  const token = generateRawToken();
  const tokenId = randomUUID();
  const cfEnv = {
    OTTER_LOCAL_D1_ID: state.owner.id,
    OTTER_LOCAL_WORKER_NAME: `otter-local-${instanceId}`,
    OTTER_CF_PERSIST_PATH: persist,
  };
  let child: ChildProcess | undefined;
  let markerCreated = state.owner.initialized;
  let stopping: Promise<void> | undefined;
  const sql = async (query: string) => {
    await validateOwned(state);
    const output = await runCf(
      [
        "d1",
        "raw",
        state.owner.id,
        "--local",
        "--mode",
        "test",
        "--persist-to",
        persist,
        "--sql",
        query,
        "--quiet",
      ],
      API_DIR,
      cfEnv,
    );
    return parseRawD1Output(output);
  };
  const verifyMarker = async () => {
    const result = await sql("SELECT key,value FROM _test_marker");
    const marker = Object.fromEntries(
      (result[0]?.results ?? []).map((row) => [row.key, row.value]),
    );
    if (marker.owner !== state.owner.id || marker.env !== mode)
      throw new Error("D1 ownership marker mismatch");
  };
  const stop = (resetDemo = false) =>
    (stopping ??= (async () => {
      if (child) {
        await stopChild(child);
        child = undefined;
      }
      await validateOwned(state);
      if (markerCreated) {
        await verifyMarker();
        await sql(`DELETE FROM api_tokens WHERE id='${tokenId}'`);
      }
      await validateOwned(state);
      if (mode === "e2e" || resetDemo) await rm(state.path, { recursive: true });
      else await rm(lock);
    })().catch((error: unknown) => {
      stopping = undefined;
      throw error;
    }));
  try {
    if (state.owner.initialized) await verifyMarker();
    await runCf(
      [
        "d1",
        "migrations",
        "apply",
        state.owner.id,
        "--local",
        "--mode",
        "test",
        "--persist-to",
        persist,
        "--dir",
        join(API_DIR, "migrations"),
        "--quiet",
      ],
      API_DIR,
      cfEnv,
    );
    if (!state.owner.initialized) {
      await sql(
        `CREATE TABLE _test_marker (key TEXT PRIMARY KEY,value TEXT NOT NULL); INSERT INTO _test_marker VALUES ('owner','${state.owner.id}'),('env','${mode}');`,
      );
      markerCreated = true;
      state.owner.initialized = true;
      await writeFile(join(state.path, "owner.json"), JSON.stringify(state.owner), { mode: 0o600 });
    }
    await verifyMarker();
    const hash = await hashToken(token);
    await sql(
      `INSERT INTO api_tokens (id,token_hash,token_prefix,email,label,created_at,expires_at) VALUES ('${tokenId}','${hash}','${token.slice(0, 12)}','${email}','Local fixture',${Date.now()},${Date.now() + 24 * 60 * 60 * 1000});`,
    );
    const port = options.port ?? (await availablePort());
    child = spawn(
      CF_BIN,
      [
        "dev",
        "--mode",
        "test",
        "--",
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--strictPort",
      ],
      { cwd: API_DIR, env: isolatedEnv(cfEnv), detached: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    let log = "";
    for (const stream of [child.stdout, child.stderr])
      stream?.on("data", (data) => {
        log = (log + String(data)).slice(-12000);
      });
    const url = `http://127.0.0.1:${port}`;
    const request = (path: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (!headers.has("authorization")) headers.set("authorization", `Bearer ${token}`);
      return fetch(`${url}${path}`, {
        ...init,
        headers,
        redirect: "manual",
        signal: init.signal ?? AbortSignal.timeout(60_000),
      });
    };
    const deadline = Date.now() + 60_000;
    let ready = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`Worker exited before readiness: ${log}`);
      try {
        // biome-ignore lint/performance/noAwaitInLoops: readiness polling is sequential
        const response = await request("/api/me", { signal: AbortSignal.timeout(1000) });
        if (response.ok && ((await response.json()) as { email: string }).email === email) {
          ready = true;
          break;
        }
      } catch {
        /* Readiness retries are bounded by the deadline. */
      }
      await delay(200);
    }
    if (!ready) throw new Error(`Worker failed authenticated readiness: ${log}`);
    if (!state.owner.fixtureVersion && !options.reset) {
      if (mode === "demo" || options.catalog === "demo") {
        for (const snapshot of await demoSnapshots()) {
          // biome-ignore lint/performance/noAwaitInLoops: preserve fixture history order
          const response = await request("/api/snapshots", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(snapshot),
          });
          if (!response.ok)
            throw new Error(`Demo seed failed: ${response.status} ${await response.text()}`);
        }
        for (const label of ["Studio backups", "Travel backups"]) {
          // biome-ignore lint/performance/noAwaitInLoops: deterministic seed order
          const response = await request("/api/webhooks", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ label }),
          });
          if (!response.ok) throw new Error(`Webhook seed failed: ${response.status}`);
        }
      }
      state.owner.fixtureVersion = FIXTURE_VERSION;
      await writeFile(join(state.path, "owner.json"), JSON.stringify(state.owner), { mode: 0o600 });
    }
    return { mode, instanceId, email, token, url, state, request, sql, verifyMarker, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
export type LocalRuntime = Awaited<ReturnType<typeof startLocalRuntime>>;
