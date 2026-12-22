# JB-Router Deployer

The Deployer is a small website that installs JB-Router on **the visitor's own Cloudflare account** and keeps managing that installation afterwards: update, redeploy, change the address, replace or cut the Cloudflare connection.

It is a separate Cloudflare Worker (`deployer/`), independent of JB-Router itself. The public copy runs at <https://jb-router.ir>. Anyone can run their own copy; see [Run your own copy](#run-your-own-copy).

## What a visitor does

1. **Connect Cloudflare.** Create an API token on Cloudflare (the page opens Cloudflare with the right permissions already selected) and paste it. If the Deployer has an OAuth client, a "Sign in with Cloudflare" button is offered as well.
2. **Choose a Deployer password.** It protects the visitor's space on the Deployer.
3. **Choose the address.** Either the free `<name>.<account>.workers.dev` address, or a domain / subdomain that is already in the same Cloudflare account. With a custom domain the workers.dev address is switched off, so the installation has exactly one address.
4. **Install.** The page shows every step live. At the end it shows the first sign-in password of the new JB-Router, once.

After that the visitor has a panel: status, installed and latest version, address, connection, security, and the history of every run.

## Permissions

| Permission | When | Why |
|---|---|---|
| Account · Workers Scripts · Edit | always | create and update the JB-Router Worker, its settings and its address |
| Account · Account Settings · Read | always | know which account is connected |
| Zone · Zone · Read | own domain only | list the domains to choose from |
| Zone · DNS · Read | own domain only | check for records that would be in the way; nothing is changed |

The Deployer never asks for DNS write access. When a custom domain is attached, Cloudflare itself creates the record and the certificate.

## What the Deployer does and does not do

- It installs only **signed releases** of JB-Router: the manifest's Ed25519 signature is checked against the key pinned in `jb.config.json`, then the SHA-256 of the bundle and of every file. A release older than one it has already seen is refused.
- It never deletes or rewrites a DNS record, and it refuses a hostname that already has records or belongs to another Worker.
- It refuses to touch a Worker that is not a JB-Router (one without the `ROUTER_CORE` storage binding). An existing JB-Router is taken over only after the visitor ticks a box.
- An update keeps the data, the settings and the secrets of the installation. A setting whose value the owner changed is kept.
- Deleting the Deployer space, or cutting the connection, leaves the installed JB-Router running. The Deployer cannot delete an API token on Cloudflare; the visitor does that in the Cloudflare dashboard.

## How data is kept

- One space per Cloudflare account id, in its own Durable Object (`Tenant`). Spaces cannot read each other.
- The Cloudflare token (or OAuth tokens) is encrypted with AES-256-GCM before it is stored. The key comes from the Worker secret `DEPLOYER_MASTER_KEY`, and each value is bound to its space and purpose. A token is never sent back to the browser and never logged.
- The Deployer password is stored only as a salted scrypt hash.
- The first sign-in password of a new JB-Router is kept encrypted until it is shown, then erased. It can be shown once.
- Sign-in is: connect the same Cloudflare account, then the Deployer password. A forgotten password is replaced by connecting the account again, which proves control of it; that also signs out every other session.
- Sessions last 7 days and end after 24 hours without use. Cookies are `__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict`. Nothing secret is kept in browser storage (only the theme and language choice).
- Sensitive actions (deploy, change address, replace or cut the connection, change password, delete the space, show the first password) ask for the password again after ten minutes.
- Five wrong passwords lock the space for 15 minutes. Connecting, signing in and release checks are also limited per network address.
- Every write must come from the Deployer's own page (`Origin` check plus a custom header). Responses carry a strict Content-Security-Policy; scripts load only from the site itself.

The operator of a Deployer copy holds the master key and the storage, and so could technically read the stored tokens. Use a copy you trust, or run your own.

## Run your own copy

You need a Cloudflare account and Node 22.

1. Create the master key. Keep it only as a Worker secret:

   ```bash
   printf 'DEPLOYER_MASTER_KEY=%s\n' "$(openssl rand -base64 32)" > /tmp/deployer.env
   ```

2. Describe your address in `deployer/wrangler.local.json` (git-ignored):

   ```json
   {
     "routes": [{ "pattern": "deploy.example.com", "custom_domain": true }],
     "workers_dev": false,
     "vars": { "PUBLIC_ORIGIN": "https://deploy.example.com" }
   }
   ```

   Without this file the Deployer is published on its workers.dev address.

3. Deploy, passing the secret the first time only:

   ```bash
   npm install
   npm run deployer:deploy -- --secrets-file /tmp/deployer.env
   rm /tmp/deployer.env
   ```

   Later deployments are `npm run deployer:deploy`; secrets stay in place.

If `DEPLOYER_MASTER_KEY` is replaced, existing spaces can no longer be opened. Their owners connect again and choose a new password.

A missing file under `/assets/` answers 404, never the page. Right after a deployment, a browser that still holds the previous page may see that for a moment; a reload fixes it.

### "Sign in with Cloudflare" (optional)

The token path works without any setup. To offer the OAuth button as well:

1. In the Cloudflare dashboard open **Manage Account → OAuth clients** and create a client.
   - Redirect URL: `<your origin>/api/oauth/callback`
   - Scopes: `workers-scripts.write`, `account-settings.read`, `offline_access`, and for custom domains `zone.read`, `dns.read`
2. Store the client id and secret:

   ```bash
   npx wrangler secret put CF_OAUTH_CLIENT_ID --config deployer/wrangler.jsonc
   npx wrangler secret put CF_OAUTH_CLIENT_SECRET --config deployer/wrangler.jsonc
   ```

The button appears as soon as both secrets exist. This path uses the authorization-code flow with PKCE (S256) and a refresh token.

### Settings

| Name | Kind | Meaning |
|---|---|---|
| `DEPLOYER_MASTER_KEY` | secret, required | 32 random bytes, base64. Encrypts stored credentials and signs cookies. |
| `PUBLIC_ORIGIN` | variable | The one address the Deployer answers on, for example `https://deploy.example.com`. Writes from any other origin are refused. |
| `CF_OAUTH_CLIENT_ID`, `CF_OAUTH_CLIENT_SECRET` | secrets, optional | Turn on "Sign in with Cloudflare". |

## Development

```bash
npx wrangler dev --config deployer/wrangler.jsonc   # the API on http://127.0.0.1:8787
npm run deployer:dev                                # the pages, with /api proxied to it
npx vitest run tests/unit/deployer                  # tests
```

Layout:

- `deployer/worker/` — the API: `index.js` (routes), `tenant.js` (one space), `lobby.js` (connections under way, attempt counters, cached release), `pipeline.js` (the steps of a run), `release.js` (download and verification), `cfapi.js`, `domains.js`, `oauth.js`, `permissions.js`, `crypto.js`, `http.js`.
- `deployer/web/` — the pages (React, Tailwind). Texts are in `src/locales/fa.js` and `en.js`; a test keeps the two in step.

The Deployer installs whatever the latest signed JB-Router release is. Publishing a new JB-Router release needs no change here.

## Limits

- The connected account must already have a workers.dev name (Cloudflare creates it when "Workers & Pages" is opened once), or a domain for the custom-domain path.
- One JB-Router installation per Deployer space.
- A custom domain can take a minute or two until Cloudflare has issued the certificate; the health step waits for it.
