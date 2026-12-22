# Deployment

## First deployment

```bash
git clone https://github.com/EmamShahrooz-JB/JB-Router.git
cd JB-Router
npm install

npx wrangler login
npx wrangler secret put INITIAL_PASSWORD   # the dashboard password; choose a long one
npm run deploy
```

`npm run deploy` runs the tests, builds the dashboard and the Worker, checks the bundle and publishes. Wrangler prints the address, `https://jb-router.<your-subdomain>.workers.dev`.

## Settings that belong to your deployment

The repository contains no address, domain or account of any particular deployment. Keep yours in `wrangler.local.json`, next to `wrangler.jsonc`. The file is ignored by git and merged over the public configuration by `npm run deploy`.

```json
{
  "routes": [{ "pattern": "router.example.com", "custom_domain": true }],
  "workers_dev": false,
  "vars": {
    "BASE_URL": "https://router.example.com",
    "CLOUDFLARE_ACCOUNT_ID": "<your 32-character account id>"
  }
}
```

| Key | Use |
|---|---|
| `routes` | Your own domain. Its zone must be in the same Cloudflare account. |
| `workers_dev` | `false` turns the `workers.dev` address off once your domain works. |
| `vars` | Extra variables; see [ENVIRONMENT.md](ENVIRONMENT.md). They are added to the ones in `wrangler.jsonc`. |
| `name` | A different Worker name. Also set `CLOUDFLARE_SCRIPT_NAME` to the same value. |

Any other top-level key of `wrangler.jsonc` can be overridden the same way.

Without `wrangler.local.json`, `npm run deploy` publishes the public configuration unchanged.

## Updating

- **From the dashboard:** see [UPDATES.md](UPDATES.md). Routes, domains, secrets and variables are not changed by a dashboard update.
- **From source:** `git pull`, `npm install`, `npm run deploy`.

## Deploying from GitHub Actions

`.github/workflows/deploy.yml` runs only when you start it by hand (**Actions → Deploy → Run workflow**). It needs the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. It deploys the public configuration, because `wrangler.local.json` is not in the repository; set your domain in the Cloudflare dashboard if you deploy this way.

## Keeping your deployment private

- Do not commit `wrangler.local.json`, `.dev.vars` or anything containing your domain, account ID or tokens.
- A public fork shows its Actions logs to everyone. Wrangler prints the deployed address there.
- The dashboard address is not a secret, but there is no reason to publish it. The password, the lockout and HTTPS protect it either way.
