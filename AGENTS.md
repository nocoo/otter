# Otter

Configuration backup snapshots across a CLI (`apps/cli`, `@nocoo/otter`), Vite/React web workspace (`apps/web`, `@nocoo/basalt`), Cloudflare Worker (`apps/api`), and native macOS Swift/AppKit app (`apps/macos`), backed by `packages/core` and `packages/api`.
Docs: [README](README.md) · [Architecture](docs/01-architecture.md) · [Backup Design](docs/features/04-configuration-backup-redesign.md) · [Development](docs/10-development.md) · [Collectors](docs/02-collectors.md) · [Native Workspace](docs/features/03-macos-agent-workspace.md) · [Basalt UI](docs/13-basalt-workspace.md) · [Local Envs](docs/12-local-environments.md) · [Release](docs/11-agent-release.md) · [Retrospective](Retrospective.md)

## Commands & Pitfalls

- Build order before `test:l2` / E2E: `bun run --cwd packages/core build && bun run --cwd apps/cli build && bun run --cwd packages/api build && bun run build` (emits SPA `apps/web/dist` and Worker Build Output v1 `apps/api/.cloudflare/output`).
- Cloudflare CLI (`cf@1.0.0`, `apps/api/cloudflare.config.ts`): `bun run --cwd apps/api cf:typegen` (`cf workers types`), `bun run --cwd apps/api dev` (`cf dev`), `bun run --cwd apps/api build` (`cf build`), `bun run --cwd apps/api deploy:check` (`cf deploy --prebuilt --dry-run`); D1 migrations use database UUID (`cf d1 migrations apply 4004e775-8d54-4528-b3f2-3dd198ceeb51 --dir apps/api/migrations`).
- Stale incremental cache: none by default (`bun check --no-script -p <ws>` via `bun run typecheck`); `packages/core` and `apps/cli` emit JS/d.ts with `bun build --no-bundle --dts`.
- Toolchain & hooks: Bun 1.5.0 native (`bunfig.toml` replaces `biome.json` and `vitest.config.ts`); `bun run check` runs `bun fmt --check --no-script && bun lint --no-script --max-warnings=0 && bun run typecheck`. Zero-dep `.githooks/pre-commit` (`core.hooksPath=.githooks`) runs staged fmt/lint, `gitleaks`, and index-snapshot `bun check`; `.githooks/pre-push` runs `osv-scanner`, full-history `gitleaks`, and `bun run test:l2` (`scripts/run-l2.ts` -> `bun test`).
- Local dev gateway: `bun run dev` (`otter.dev.hexly.ai` -> `:7019`, Demo/E2E/Prod), `bun run dev -- --mode e2e`, `bun run dev:built`; stop before `demo:reset`.
- Acceptance & native: `bun scripts/verify-environments.ts`, `bun scripts/verify-basalt.ts`, `bun run macos:test`, `bun run macos:package`.

## Invariants

- **Immutable snapshots**: Preserve source bytes and symlinks per policy; snapshot locally first, then upload identical content (configs may contain secrets).
- **Single Worker & storage**: `packages/api` exports a Hono factory for `apps/api`; `/api/*` serves browsers, `/ingest/*` serves CLI/webhooks; sync D1 and R2.
- **Fail-closed auth**: Access JWT falls through to verified Bearer tokens; never stamp identity by localhost/mode; Demo/E2E seed fixture tokens into local D1.
- **Gateway isolation**: Only interactive Prod injects `OTTER_DEV_API_TOKEN` from `apps/web/.env`; Vite has no prod proxy.
- **E2E isolation**: Automated E2E never reads daily `.env`, refuses inherited Prod credentials, and disables server reuse.
- **Workspace & npm**: Build `packages/core` declarations before TS checks; `@nocoo/otter` (`apps/cli`) is the sole npm package (`@otter/core` unpublished).
- **UI & D1**: Use published `@nocoo/basalt` controls/tokens ([Basalt UI](docs/13-basalt-workspace.md)); verify D1/HTTP/CLI via `test:worker` and `test:l2`.
- **Dev TLS & native pipes**: Keep trusted dev TLS and Vite allowlists (`otter.dev.hexly.ai`); serialize `apps/macos` pipe writes/closes and surface errors.
- **Release & CD**: Follow [Release](docs/11-agent-release.md) (9-file sync, changelog, tag, native artifacts); `main` runs Worker CD; `npm publish` needs auth. For `/api/live` and monitoring setup, use `system1-live`.

## Quality Exceptions

Follows `system1-quality` ([quality-slots.yml](.github/workflows/quality-slots.yml); `quality / Z1: Gate` required on `main`, Worker CD via [pipeline.yml](.github/workflows/pipeline.yml)).

- All 12 slots `enforced` (`L1`: `bun test --coverage` via `base-ci` `bun-test` aggregate LCOV gate >=90% lines/functions + 0 unimported files; `L2`: `apps/api test` stays on `@cloudflare/vitest-pool-workers` + `vitest@4.1.11` with `@vitest/mocker@4.1.12` security override; `L3`: `scripts/run-l2.ts` runs `bun test`; `L3`/`L4`/`P1` `deploy:check` reuse `B1` artifacts); `@nocoo/otter` npm publish is `manual`.
- `L1` `bunfig.toml` coverage excludes `apps/api/**` (`L2`), `.tsx` UI/hooks (`L4`), `scripts/**`, `**/__tests__/**`, `**/e2e/**`, and thin entrypoints/infra glue (e.g. `packages/api/src/app.ts`, `apps/web/src/api.ts`). Bun LCOV lacks `BRF/BRH` branch records and ignores `/* v8 ignore */`.
- `bun lint` gaps vs removed Biome: no `css/*` rules (CSS excluded from `[fmt]`), no `html/*` rules, no `performance/noDelete` (only `eslint/no-delete-var`), and no `security/noSecrets` (covered by `G1: gitleaks`). `apps/web/tsconfig.json` and `packages/api/tsconfig.json` exclude `**/*.test.ts` so `bun` globals do not leak into prod browser/worker typechecks.
- Path-filtered `.github/workflows/macos.yml` runs `macos:test` and `macos:package`; Swift 95% coverage and strict static analysis remain `planned`.

## Resources & Isolation

| Lane | Endpoint / State | Boundary |
| --- | --- | --- |
| Dev / Demo | `https://otter.dev.hexly.ai` -> `:7019`; `apps/api/.cloudflare/environments/demo` | Persistent local Demo; stop server before `demo:reset`; interactive Prod uses `apps/web/.env` |
| Tests (L3 / L4) | `127.0.0.1:27019` (`run-e2e-spa.ts`) / dynamic loopback (`run-api-e2e.ts`); fresh dir + D1 marker | Run browser suites serially with SPA builds (`apps/web/dist`); guarded cleanup; never copy daily creds |
| Prod | `https://otter.hexly.ai` (SPA + Access), `https://otter.worker.hexly.ai` (API/CLI); D1/R2 | Read-only (`bun run verify:web https://otter.worker.hexly.ai`) unless authorized; `workers_dev = false` |

See [Local Envs](docs/12-local-environments.md) for the full gateway, lock, and cleanup contract.
