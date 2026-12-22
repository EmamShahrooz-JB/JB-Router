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

## Deploy

There are two ways. Both put JB-Router in **your own** Cloudflare account; the free plan is enough (one Worker, static assets and one SQLite-backed Durable Object).

### 1. With the Deployer (no terminal)

Open **<https://jb-router.ir>** and follow the four steps:

1. **Connect Cloudflare.** The page opens Cloudflare with the right permissions already selected; create the API token and paste it.
2. **Choose a Deployer password.** It protects your space on the Deployer.
3. **Choose the address.** The free `workers.dev` address, or a domain or subdomain that is already in your Cloudflare account.
4. **Install.** Every step is shown live. At the end you get the first sign-in password of your JB-Router. It is shown once, so copy it.

The Deployer installs the latest signed release and checks its signature first. Afterwards its panel shows the state of your installation and lets you update it, deploy it again, change the address, and replace or cut the Cloudflare connection. The page is available in English and Persian.

What it asks for, what it stores and how to run your own copy: [docs/DEPLOYER.md](docs/DEPLOYER.md).

### 2. From the command line

You need Node.js 22.19 or newer.

```bash
git clone https://github.com/EmamShahrooz-JB/JB-Router.git
cd JB-Router
npm install

npx wrangler login
npx wrangler secret put INITIAL_PASSWORD   # the dashboard password; choose a long one
npm run deploy
```

`npm run deploy` runs the tests, builds the dashboard and the Worker, checks the bundle, and publishes. Wrangler prints the address, `https://jb-router.<your-subdomain>.workers.dev`.

To use your own domain, or to keep any other setting of your deployment out of the repository, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

### After the first sign-in

Open the address, sign in, then:

1. **Settings → Security** → change the password if the Deployer generated it for you.
2. **Providers** → connect at least one provider.
3. **Endpoint & Key** → create an API key.
4. **CLI Tools** → copy the ready-made configuration for your tool.

## Updating

When a new release is published, the dashboard shows what changed and offers **Update now** or **Not now**. Nothing is installed without your confirmation and your password. Each release is signed; the dashboard verifies the signature and the checksum of every file, takes a snapshot of your data, publishes the new version, checks it, and returns to the previous version by itself if a check fails. **Version Management** lists every version, lets you roll back, and keeps a report of each update.

Installing from the dashboard needs a Cloudflare API token stored as a secret, set up once: [docs/UPDATES.md](docs/UPDATES.md). Without it you still get the notification, and you can update either from the Deployer panel (**Update**) or with `git pull && npm install && npm run deploy`.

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

- [docs/DEPLOYER.md](docs/DEPLOYER.md) — the Deployer: installing and managing JB-Router from the browser, what it stores, running your own copy
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — deployment from the command line, your own domain, settings kept out of the repository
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
