# Configuration

Secrets are set with `wrangler secret put <NAME>`. Plain variables go in the `vars` block of `wrangler.local.json` (see [DEPLOYMENT.md](DEPLOYMENT.md)) or the Cloudflare dashboard. A dashboard update keeps the values you set. For local development both go in `.dev.vars`.

## Secrets

| Name | Required | Meaning |
|---|---|---|
| `INITIAL_PASSWORD` | yes | Dashboard password until one is set in the UI. |
| `GOOGLE_AI_PLAN_CLIENT_ID`, `GOOGLE_AI_PLAN_CLIENT_SECRET` | no | Google client for the Google AI plan provider; see [SECRETS.md](SECRETS.md). |
| `JWT_SECRET` | no | Session signing key. Generated when absent. |
| `API_KEY_SECRET` | no | API key checksum key. Generated when absent. |
| `MACHINE_ID_SALT` | no | Salt for the deployment identifier. Generated when absent. |
| `DEPLOYMENT_ID` | no | Fixed deployment identifier. Generated when absent. |
| `CLOUDFLARE_DEPLOY_TOKEN` | no | Cloudflare API token with **Workers Scripts → Edit**. Lets the dashboard install updates and roll back. See [UPDATES.md](UPDATES.md). |
| `GITHUB_TOKEN` | no | Read-only GitHub token. Only raises GitHub's rate limit for the "new commits" count; releases are public and need no token. |
| `PASSWORD_RESET_NONCE` | no | Change its value to discard the stored dashboard password once. See [SECRETS.md](SECRETS.md). |

## Variables

| Name | Default | Meaning |
|---|---|---|
| `BASE_URL` | request origin | Public address, e.g. `https://router.example.com`. Set it when you use a custom domain so OAuth and SSO redirects use that address. |
| `ALLOW_DISABLE_LOGIN` | off | `true` allows turning the dashboard login off in Settings. Use only when Cloudflare Access protects the Worker. |
| `AUTH_COOKIE_SECURE` | automatic | `true` forces the `Secure` cookie attribute. |
| `ENABLE_REQUEST_LOGS` | `false` | `true` stores request and response bodies for the log viewer. Bodies can contain prompts. |
| `OBSERVABILITY_ENABLED` | `true` | Records per-request details for the Usage pages. |
| `USAGE_RETENTION_DAYS` | `90` | Days of usage history to keep. |
| `REQUEST_DETAILS_RETENTION_DAYS` | `7` | Days of per-request detail to keep. |
| `UPDATE_CHECK_REPO` | `EmamShahrooz-JB/JB-Router` | `owner/repo` whose latest signed release is offered as an update. `off` disables the check. Releases must be signed with a key pinned in `jb.config.json`, so pointing this at another repository only works for a fork that pins its own key. |
| `CLOUDFLARE_ACCOUNT_ID` | none | The account that holds this Worker. Needed for dashboard updates and rollback. |
| `CLOUDFLARE_SCRIPT_NAME` | `jb-router` | The Worker's name, if you changed it. |
| `MODEL_CATALOG_SYNC` | on | `off` disables the daily model catalog refresh. |
| `ALLOW_PRIVATE_UPSTREAMS` | off | Development only. `true` lets providers point at localhost and private addresses. Never set it in production. |

## Bindings

Declared in `wrangler.jsonc`; you do not normally change them.

| Binding | Type | Use |
|---|---|---|
| `ROUTER_CORE` | Durable Object (`RouterCore`, SQLite) | Database, routing state, scheduled jobs. |
| `ASSETS` | Static assets | The dashboard. |
| `CF_VERSION` | Version metadata | Tells the Worker which Cloudflare version it is running, so an update can confirm that the new version took over. |

A cron trigger runs every 15 minutes. It only makes sure the Durable Object's own alarm is armed; the alarm runs token refresh, quota checks, retention and catalog sync.
