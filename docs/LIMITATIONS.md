# Differences from the desktop original

JB-Router runs on Cloudflare Workers. A Worker has no local disk, cannot start programs, cannot listen on a port and cannot open a browser. Features of 9router that depend on those were removed or replaced. Nothing here fails silently: the API answers with a clear error and the dashboard does not offer the option.

## Not available

| Feature | Why | What to do instead |
|---|---|---|
| Browser-session providers: `chatgpt-web`, `gemini-web`, `muse-web`, `grok-web` | Need a local browser | Use the API-key or OAuth variant of the provider |
| `devin-cli`, `local-device` speech | Need a local program or audio device | Use a hosted provider |
| MITM proxy and certificate install | Needs a local port and system trust store | Point the tool at JB-Router directly (CLI Tools page) |
| Writing CLI tool config files for you | No access to your disk | CLI Tools page generates the file; copy or download it |
| Importing credentials from installed apps (Cursor, Kiro, Zed, …) | No access to your disk | Sign in with OAuth or paste a key |
| Tunnel and Tailscale | A Worker is already public | Use the Worker address or a custom domain |
| SAML single sign-on | Its XML-signature library cannot run on Workers | OIDC, or Cloudflare Access in front of the Worker |
| In-app update and shutdown | Nothing to restart | `npm run deploy`; the sidebar shows when a newer release exists |
| Local Headroom and pxpipe processes | Cannot start programs | Headroom: enter the URL of an instance you host. pxpipe: not included |
| Forgot-password by deleting a local file | No local file | `PASSWORD_RESET_NONCE`, see [SECRETS.md](SECRETS.md) |

## Works differently

- **OAuth sign-in for providers whose redirect goes to `localhost`.** The provider cannot redirect to a Worker for those client IDs. After approving, copy the address from the browser's address bar and paste it into the dialog.
- **Scheduled work** (token refresh, quota checks, retention) runs from a Durable Object alarm instead of in-process timers. Intervals are the same; a job starts at most one tick (a few minutes) late.
- **Request logs and translator samples** are stored in the database rather than as files.
- **Outbound proxies.** `http://` and `socks5://` proxies are reached through Cloudflare's socket API instead of a Node agent. `https://` proxies are not supported, and a proxy hosted on Cloudflare cannot reach targets that are also on Cloudflare.
- **Login cannot be turned off** unless `ALLOW_DISABLE_LOGIN=true`, because the address is reachable from the internet.

## Platform limits to keep in mind

- All API traffic passes through one Durable Object. This suits personal and small-team use.
- Cloudflare plan limits apply (requests per day, CPU time per request, Durable Object storage). The free plan is enough for light use.
- A response stream ends when the client disconnects or the provider closes it; very long idle streams can be cut by the platform.
