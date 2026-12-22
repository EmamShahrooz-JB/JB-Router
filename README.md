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

`npm run deploy` runs the tests, builds the dashboard and the Worker, checks the bundle, and publishes. Wrangler prints the address.

`wrangler.jsonc` publishes to the custom domain `admin.jb-router.ir` and keeps the `workers.dev` address off. Before deploying to your own account, put your domain in `routes` (its zone must be in the same Cloudflare account), or remove `routes` and set `workers_dev` to `true` to get `https://jb-router.<your-subdomain>.workers.dev`.

Open that address, sign in with the password you set, then:

1. **Providers** → connect at least one provider.
2. **Endpoint & Key** → create an API key.
3. **CLI Tools** → copy the ready-made configuration for your tool.

To deploy from GitHub instead, add the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`; the workflow in `.github/workflows/deploy.yml` deploys every push to `main`. Set `INITIAL_PASSWORD` once with `wrangler secret put` — it is never stored in the repository.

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

- [docs/SECRETS.md](docs/SECRETS.md) — which secrets exist, how to set, rotate and reset them
- [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md) — every configuration variable
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — how the Worker, the Durable Object and the dashboard fit together
- [docs/LIMITATIONS.md](docs/LIMITATIONS.md) — what differs from the desktop original, and why
- [CHANGELOG.md](CHANGELOG.md)

## Branding and version

The name, tagline, creator and repository live in `jb.config.json`; the version lives in `package.json`. Both are read at build time, so the dashboard, the API and the manifest always agree.

## License and credit

MIT — see [LICENSE](LICENSE). JB-Router is based on 9router v0.6.3 by decolua and contributors; the original license text is kept in [LICENSE.upstream](LICENSE.upstream).
