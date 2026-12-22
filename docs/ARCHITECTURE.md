# Architecture

```
Browser / CLI tool
      │
      ▼
Edge Worker (worker/index.ts)           stateless, runs in every Cloudflare location
  • serves the dashboard (static assets, SPA fallback)
  • rewrites /v1, /v1beta, /responses, /codex/* to internal /api paths
  • strips client-supplied x-jb-* headers, adds client IP and location
  • forwards every API call to ↓
      │
      ▼
RouterCore (worker/core.ts)             one Durable Object, SQLite storage
  • route table generated from src/app/api/** (worker/routes.gen.ts)
  • auth guard, dashboard API, gateway handlers (src/sse, open-sse)
  • database (src/lib/db), background jobs (alarm)
      │
      ▼
AI providers
```

## Why one Durable Object with SQLite

The data layer of the original project is written for one process with a synchronous SQLite handle: repositories read, merge and write inside transactions in about 25 places, and routing keeps in-memory state such as account cool-downs, round-robin cursors and de-duplicated token refreshes.

On Cloudflare, the SQLite database inside a Durable Object is the only store that offers synchronous statements and real transactions (`ctx.storage.sql`, `transactionSync`). A single `RouterCore` instance therefore plays the role of that one process: one writer, consistent routing state, no races between isolates. D1 was considered and rejected, because it is asynchronous and has no interactive transactions; using it would have meant rewriting every repository and accepting lost updates.

The cost is that all API requests pass through one object in one location. Chat traffic is I/O-bound (the object mostly waits on the provider), so this suits a personal or small-team gateway. It is not a design for thousands of concurrent streams.

## Request path

1. `worker/index.ts` decides: static asset, skill file, or API.
2. API requests go to `RouterCore.fetch`, which waits for boot (schema migration, secret bootstrap) and calls `handleAppRequest`.
3. `worker/app.ts` matches the path in the generated route table, applies the access guard (`src/lib/auth/accessGuard.js`), and calls the route module's method handler. Route modules keep the `export async function GET(request, { params })` shape of the original, with `next/server` and `next/headers` replaced by small shims in `worker/shims/`.
4. Gateway handlers resolve the model, pick credentials, translate the request, call the provider through the executor, and translate the stream back.

Server code that used to call itself over `http://127.0.0.1` now uses `internalFetch`, which dispatches inside the same object.

## Storage handle rule

Cloudflare can evict a Durable Object and construct it again inside the same isolate. Module-level state survives that; the old `ctx.storage` does not. The database adapter therefore looks the storage up on every call (`src/lib/db/driver.js`) and never captures it. `tests/unit/driver.test.js` guards this.

## Background jobs

`src/lib/platform/jobs.js` lists the jobs (token refresh, quota auto-ping, retention, connection cleanup, model catalog sync) with their intervals and stores the last result of each. A Durable Object alarm ticks them; the cron trigger exists only to re-arm the alarm if it was ever lost. The **JB-Router** page shows the last run and status of each job.

## Dashboard

`web/` is a Vite single-page app. It reuses the dashboard components under `src/app/(dashboard)` and `src/shared`; `next/link`, `next/navigation`, `next/image` and `next/dynamic` are replaced by shims in `web/shims/`. Pages are loaded lazily per route. The build output in `dist/client` is uploaded as static assets.

Version and branding come from `package.json` and `jb.config.json` through `scripts/gen-app-info.mjs`. The icon font is a subset built by `scripts/build-icon-font.mjs`; run `npm run icons:subset` after using a new icon name, otherwise the icon shows as text.

## Deploys and the Durable Object

A deploy reaches the edge Worker within seconds. A Durable Object that is busy keeps its old code until it goes idle or a deadline passes; Cloudflare's default deadline is 5 minutes. `wrangler.jsonc` sets it to 30 seconds (`durable_objects.code_update_strategy`). For up to 30 seconds after a deploy the API can therefore still answer with the previous version, and a response stream that is still open at the deadline is cut. To switch at once, run `npx wrangler deploy --durable-objects-code-update-mode immediate`.

The first deploy to a new account needs a few seconds before the Durable Object is reachable; until then `/api/*` answers `503 core_unavailable`.

## Addresses and HTTPS

A fresh deployment answers at its `workers.dev` address. Your own domain, and turning `workers.dev` off, belong in the git-ignored `wrangler.local.json` (see [DEPLOYMENT.md](DEPLOYMENT.md)); the repository holds no address of any particular deployment. Per-version preview addresses are switched off (`preview_urls`).

Plain HTTP is not served. The API redirects reads to HTTPS and refuses writes with `403 https_required`; the dashboard page moves itself to HTTPS before it loads. Local development over `http://localhost` is unaffected.

## Updates and rollback

The updater (`src/lib/updater`) never replaces running code itself. It asks Cloudflare to do it, through the same public API `wrangler deploy` uses, with a token the owner stored as a secret.

1. **Release.** The Release workflow packs the built Worker module and every static file into one gzip bundle, writes a manifest with the SHA-256 of each file, and signs the manifest with Ed25519. The public key is compiled into every build (`jb.config.json` → `releaseKeys`).
2. **Run.** An update is a row in `updateRuns` that the Durable Object alarm advances step by step: download, verify, compatibility, snapshot, upload, publish. Each step is saved before the next begins, so a restart resumes instead of repeating.
3. **Hand-over.** Publishing restarts the Durable Object on the new code. The run is in the database, so the *new* version picks it up, sees from the `CF_VERSION` binding that it is the version the run expected, and checks itself. On failure it publishes the previous version again.
4. **Watchdog.** `worker/watchdog.ts` lives in the stateless outer Worker. When the Durable Object errors, it probes it three times and, if the newest deployment carries the updater's marker and is 75 seconds to 30 minutes old, publishes the version named in that marker. It needs nothing from the database, so it works when the application cannot start.

Secrets and variables are inherited by name when a version is uploaded; their values never pass through the updater. See [UPDATES.md](UPDATES.md) for the owner's view.

## Build rules

- **No top-level `await` in Worker code.** The module graph has cycles; esbuild turns a top-level await into async module initialisers that deadlock, and requests hang. `scripts/check-bundle.mjs` fails the build when one appears.
- No `eval` or `new Function` (Workers forbids them). JSON-schema validation uses `@cfworker/json-schema`.
- Node-only modules (`child_process`, `fs`, local servers, browsers) are replaced or stubbed; features that need them are listed in [LIMITATIONS.md](LIMITATIONS.md).
