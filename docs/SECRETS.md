# Secrets

JB-Router keeps secrets out of the repository, out of the dashboard bundle and out of API responses. This page lists every secret, where it lives and how to change it.

## The one you must set

| Name | Purpose |
|---|---|
| `INITIAL_PASSWORD` | Dashboard password until you change it under **Settings → Security**. |

```bash
npx wrangler secret put INITIAL_PASSWORD
```

Without it the login page shows a setup notice and nobody can sign in; there is no default password. After you set a new password in the dashboard, the dashboard password is stored as a bcrypt hash in the database and `INITIAL_PASSWORD` is no longer consulted.

## Generated for you

These are created on first start with a cryptographic random generator and stored in a private table of the Durable Object database. That table is excluded from backups and is never returned by any API.

| Name | Purpose |
|---|---|
| `JWT_SECRET` | Signs dashboard session cookies. |
| `API_KEY_SECRET` | Signs the checksum inside JB-Router API keys. |
| `MACHINE_ID_SALT` | Derives the stable deployment identifier. |

You can supply any of them yourself with `wrangler secret put <NAME>`; a value you supply always wins over the generated one. Supply them when you want the same keys to stay valid across a database reset or a move to another account.

The **JB-Router** page shows, for each secret, whether it comes from the environment, was generated, or is missing. It never shows values.

## Provider credentials

Provider API keys and OAuth tokens that you add in the dashboard are stored in the Durable Object database in your Cloudflare account. Cloudflare encrypts Durable Object storage at rest. The dashboard shows them masked, and a database backup contains them — treat backup files as secrets.

## Rotating

| To rotate | Do this | Effect |
|---|---|---|
| Dashboard password | **Settings → Security** | Takes effect at once. |
| `JWT_SECRET` | `wrangler secret put JWT_SECRET` | Every dashboard session is signed out. |
| `API_KEY_SECRET` | `wrangler secret put API_KEY_SECRET` | Existing JB-Router API keys stop validating; create new ones. |
| A JB-Router API key | **Endpoint & Key** → delete and create | The old key is rejected immediately. |

## Optional: Google AI plan provider

The "Google AI plan" provider signs in with a Google OAuth client. JB-Router does not ship that client in its source code; GitHub's secret scanning rejects it, and a client ID and secret belong in configuration. Until both values are set, the provider's sign-in answers `501 provider_not_configured` and every other provider works as usual.

| Name | Purpose |
|---|---|
| `GOOGLE_AI_PLAN_CLIENT_ID` | OAuth client ID, ends in `.apps.googleusercontent.com`. |
| `GOOGLE_AI_PLAN_CLIENT_SECRET` | The matching client secret. |

```bash
npx wrangler secret put GOOGLE_AI_PLAN_CLIENT_ID
npx wrangler secret put GOOGLE_AI_PLAN_CLIENT_SECRET
```

The upstream project publishes the client it uses in `open-sse/providers/registry/google-ai-plan.js` of [decolua/9router](https://github.com/decolua/9router).

## Optional: updates from the dashboard

| Name | Purpose |
|---|---|
| `CLOUDFLARE_DEPLOY_TOKEN` | Lets JB-Router publish a new version of itself and roll back. Create a custom Cloudflare API token with the single permission **Account → Workers Scripts → Edit**, limited to your account. |

The token is read only inside the Worker. It is never sent to the browser, stored in the database or written to logs, reports or the audit log. To rotate it, create a new token, run `wrangler secret put CLOUDFLARE_DEPLOY_TOKEN`, and delete the old token in the Cloudflare dashboard. Details: [UPDATES.md](UPDATES.md).

The key that signs releases is not a secret of your deployment. Your installation holds only its public half.

## Lost password

1. `npx wrangler secret put INITIAL_PASSWORD` — choose the new password.
2. `npx wrangler secret put PASSWORD_RESET_NONCE` — enter any value you have not used before.

On the next request JB-Router sees the new nonce, discards the stored password hash once, and falls back to `INITIAL_PASSWORD`. Only someone who can deploy to your Cloudflare account can do this.

## Local development

Copy `.dev.vars.example` to `.dev.vars` and fill it in. `.dev.vars` is git-ignored; never commit it.

## Things that are never secret here

The dashboard bundle is public static content. It contains no keys, no password hashes and no account data; everything sensitive is fetched after login through `/api/*`.
