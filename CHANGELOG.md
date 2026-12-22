# Changelog

All notable changes to JB-Router are listed here. Versions follow
[Semantic Versioning](https://semver.org/).

## 1.0.0

First release of JB-Router: a Cloudflare Workers port of
[9router](https://github.com/decolua/9router) 0.6.3.

### Platform
- Runs entirely on Cloudflare Workers. No Node.js server, no Docker image, no local process.
- All state lives in one SQLite-backed Durable Object (`RouterCore`), so reads and writes stay transactional.
- Background work (token refresh, quota auto-ping, retention, model catalog sync) runs on Durable Object alarms with a Cron Trigger as a safety net.
- The dashboard is a static single-page app served by Workers Static Assets.

### Security
- No default password. Sign-in stays closed until the `INITIAL_PASSWORD` secret is set.
- Session, API-key and deployment secrets come from Cloudflare secrets or are generated once and stored in the database. Nothing is hard-coded.
- Login attempts are rate limited per client address.
- Requests to private and loopback addresses are blocked for provider URLs.
- Database export requires the password again.

### Dashboard
- New JB-Router page: installed and latest version, runtime, background jobs, storage and secrets status.
- New About page with project details and credits.
- CLI Tools generates configuration files to copy or download instead of writing to local disk.
- Agent skills are served by the deployment itself with its own URL filled in.
- Page transitions, loading skeletons and motion that respects the reduced-motion setting.

### Not available on Workers
- MITM proxy, built-in tunnel, automatic import of credentials from local apps and writing CLI config files directly.
- SAML single sign-on (use OIDC or Cloudflare Access).
- Providers that need a local browser or a local CLI binary: `chatgpt-web`, `gemini-web`, `muse-web`, `grok-web`, `devin-cli`, `local-device`.

See `docs/LIMITATIONS.md` for details and alternatives.
