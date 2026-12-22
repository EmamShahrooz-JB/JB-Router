<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-on-dark.svg">
    <img src="docs/assets/wordmark.svg" alt="JB-Router" height="64">
  </picture>
</p>

# JB-Router

**One endpoint for all your AI providers — running on Cloudflare Workers.**

JB-Router is an AI gateway with a dashboard. You connect your provider accounts and API keys once; your tools then talk to a single OpenAI-, Anthropic- and Gemini-compatible address. JB-Router picks the account, translates between API formats, falls back when a provider fails, and records usage.

It is a Cloudflare Workers port of [9router](https://github.com/decolua/9router) (MIT), created by **EmamShahrooz-JB**. There is no server to run: the Worker, its database and its scheduled jobs all live in your own Cloudflare account.

## What you get

- `/v1/chat/completions`, `/v1/responses`, `/v1/messages`, `/v1beta/models/*`, embeddings, images, speech and search endpoints
- Format translation between OpenAI, Anthropic, Gemini and provider-specific APIs
- Combos (ordered fallback chains), account rotation, quota tracking, usage and cost reports
- A dashboard for providers, API keys, combos, CLI tool setup, logs and settings
- Password login with lockout, optional OIDC single sign-on
- A **JB-Router** page that shows the live state of the deployment, and an **About** page
- Signed one-click updates with automatic rollback, and a **Version Management** page

## Requirements

- A Cloudflare account. The free plan works: JB-Router uses one Worker, static assets and one SQLite-backed Durable Object.
- Node.js 22.19 or newer.

## Deploy

```bash
git clone https://github.com/EmamShahrooz-JB/JB-Router.git
cd JB-Router
npm install

npx wrangler login
npx wrangler secret put INITIAL_PASSWORD   # the dashboard password; choose a long one
npm run deploy
```

`npm run deploy` runs the tests, builds the dashboard and the Worker, checks the bundle, and publishes. Wrangler prints the address, `https://jb-router.<your-subdomain>.workers.dev`.

Open that address, sign in with the password you set, then:

1. **Providers** → connect at least one provider.
2. **Endpoint & Key** → create an API key.
3. **CLI Tools** → copy the ready-made configuration for your tool.

To use your own domain, or to keep any other setting of your deployment out of the repository, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Updating

When a new release is published, the dashboard shows what changed and offers **Update now** or **Not now**. Nothing is installed without your confirmation and your password. Each release is signed; the dashboard verifies the signature and the checksum of every file, takes a snapshot of your data, publishes the new version, checks it, and returns to the previous version by itself if a check fails. **Version Management** lists every version, lets you roll back, and keeps a report of each update.

This needs a Cloudflare API token stored as a secret, set up once: [docs/UPDATES.md](docs/UPDATES.md). Without it you still get the notification and can update with `git pull && npm install && npm run deploy`.

## Use it

```bash
curl https://<your-worker>/v1/chat/completions \
  -H "Authorization: Bearer <your JB-Router key>" \
  -H "Content-Type: application/json" \
  -d '{"model":"<provider>/<model>","messages":[{"role":"user","content":"Hello"}]}'
```

| Client type | Base URL |
|---|---|
| OpenAI-compatible | `https://<your-worker>/v1` |
| Anthropic SDKs | `https://<your-worker>` |
| Gemini SDKs | `https://<your-worker>/v1beta` |

## Develop locally

```bash
cp .dev.vars.example .dev.vars   # then set INITIAL_PASSWORD
npm run dev                      # builds the dashboard, serves everything on http://localhost:8787
npm run dev:web                  # optional: dashboard with hot reload on :5173 (proxies the API to :8787)
npm test                         # unit tests
npm run build                    # production build + bundle check, no deploy
```

## Documentation

- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — first deployment, your own domain, settings kept out of the repository
- [docs/DEPLOYER.md](docs/DEPLOYER.md) — the Deployer: a website that installs JB-Router on a visitor's own Cloudflare account and manages it afterwards
- [docs/UPDATES.md](docs/UPDATES.md) — updating from the dashboard, rollback, reports, how releases are signed
- [docs/SECRETS.md](docs/SECRETS.md) — which secrets exist, how to set, rotate and reset them
- [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md) — every configuration variable
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — how the Worker, the Durable Object and the dashboard fit together
- [docs/LIMITATIONS.md](docs/LIMITATIONS.md) — what differs from the desktop original, and why
- [CHANGELOG.md](CHANGELOG.md)

## Branding and version

The name, tagline, creator and repository live in `jb.config.json`; the version lives in `package.json`. Both are read at build time, so the dashboard, the API and the manifest always agree.

## License and credit

MIT — see [LICENSE](LICENSE). JB-Router is based on 9router v0.6.3 by decolua and contributors; the original license text is kept in [LICENSE.upstream](LICENSE.upstream).
