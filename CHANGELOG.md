# Changelog

All notable changes to JB-Router are listed here. Versions follow
[Semantic Versioning](https://semver.org/).

## 1.2.1

Refresh buttons with a life of their own.

### Changed
- Every refresh button now behaves the same way: the arrow makes half a turn and takes the brand colour under the pointer, winds back while it is pressed, spins while the work runs with a light travelling round the edge of the button, and settles with a ring rippling outwards when the work is done.
- This covers "Refresh all" and the per-account refresh on Quota Tracker, "Check now" on the JB-Router and Version Management pages, the provider limit cards, the model availability check, and "Reload dashboard" after an update. Buttons with a sync or restart icon get the same motion.
- A refresh button that is working stays at full strength instead of fading like an unavailable one.
- With reduced motion the arrow only blinks while the work runs.

## 1.2.0

More motion in the dashboard.

### Added
- Sidebar: one highlight slides from the old entry to the new one, and the icon of the new entry pops.
- Segmented controls (for example Overview / Details and the time range on Usage): the selected chip slides between the options.
- Theme switch: the new theme spreads out in a circle from the theme button, and the sun / moon icon turns in. Browsers without view transitions switch at once, as before.
- Cards rise into place one after another when a page opens. Clickable cards lift slightly under the pointer.
- Usage: the totals count up to their value.
- Buttons: a band of light crosses filled buttons on hover and the icon leans in. Switches stretch while held down.
- Sign-in: the page builds up in steps, and the card shakes once when the password is refused.
- Logo: a signal travels along the route when the logo appears, while it is hovered, and continuously on the loading screen.
- The page title slides in when you move to another page.

### Notes
- All of this is switched off when the system asks for reduced motion.

### Known issues
- A release that adds a Durable Object migration or a new kind of binding cannot be installed from the dashboard; deploy it with `npm run deploy`.
- The dashboard can pause for a few seconds while Cloudflare switches versions.
- New interface text for updates is in English only.

## 1.1.4

Fixes changing the password.

### Fixed
- Changing the dashboard password failed with "Current password required" as long as no password had been set in the dashboard, that is, while the initial password of the deployment was still in use. The form did not show the "Current password" field in that case. It now does, and explains that the current password is the one you sign in with.
- A wrong current password sent you to the sign-in page and back instead of showing a message. It now shows "Invalid current password" and keeps what you typed.
- The form reports a missing current password or a new password shorter than 8 characters before sending anything.

### Known issues
- A release that adds a Durable Object migration or a new kind of binding cannot be installed from the dashboard; deploy it with `npm run deploy`.
- The dashboard can pause for a few seconds while Cloudflare switches versions.
- New interface text for updates is in English only.

## 1.1.3

A new logo.

### Changed
- New JB-Router logo: the name with a route (dot, dash, dot) in place of the hyphen, and a matching "J-B" mark. It is used in the sidebar, on the sign-in and About pages, in the loading screen, as the browser tab icon and as the app icon.
- The logo follows the light and dark themes; the tab icon follows the browser's theme.
- The app icons are now also provided as PNG, so "Add to Home Screen" on iOS shows the icon.

### Added
- The logo files for reuse are in `docs/assets/`.

### Known issues
- A release that adds a Durable Object migration or a new kind of binding cannot be installed from the dashboard; deploy it with `npm run deploy`.
- The dashboard can pause for a few seconds while Cloudflare switches versions.
- New interface text for updates is in English only.

## 1.1.2

Small corrections found while updating and rolling back a live installation.

### Fixed
- After a rollback, the prompt for the newer release opened on top of the rollback report. Choosing an older version now postpones that prompt for 24 hours, and the prompt never opens over another dialog. The sidebar notice and Version Management still show the release.
- Version Management listed a build as "Unlabelled build" when it was replaced before it ever ran, for example by a secret change right after a deploy.

### Changed
- `npm run deploy` names each version it uploads (`v<version>-<commit>`), and Version Management uses that name for builds it has not seen running.

### Known issues
- A release that adds a Durable Object migration or a new kind of binding cannot be installed from the dashboard; deploy it with `npm run deploy`.
- The dashboard can pause for a few seconds while Cloudflare switches versions.
- New interface text for updates is in English only.

## 1.1.1

The first release that can be installed from the dashboard.

### Fixed
- The release scripts were left out of the repository in 1.1.0 by an ignore rule, so `npm run deploy` failed on a fresh clone and no signed release could be built. 1.1.0 was never published as a release.
- The update report no longer presents the checks of the restored version as the checks of the failed one; both are listed separately.
- The JB-Router page showed the number of data migrations as the database schema version.
- Rolling back after a secret was changed: Cloudflare refuses such a switch unless it is forced. An automatic rollback now forces the return to the version that was live a moment ago; a manual rollback is forced only after the owner accepted that the older secrets come back, and otherwise stops with a clear message and changes nothing.

### Added
- A test that fails when a script used by the build, deploy or release steps is missing from the repository.

### Known issues
- A release that adds a Durable Object migration or a new kind of binding cannot be installed from the dashboard; deploy it with `npm run deploy`.
- The dashboard can pause for a few seconds while Cloudflare switches versions.
- New interface text for updates is in English only.

## 1.1.0

Updates can now be installed from the dashboard, with the owner's confirmation, and undone.

### Added
- Update dialog after sign-in when a newer release exists, with the release notes and two choices: Update now or Not now.
- One-click update: downloads the release, verifies it, takes a snapshot of your data, publishes the new version and checks it.
- Automatic rollback to the previous version when the new one fails its health check, plus an edge watchdog for a version too broken to check itself.
- Version Management page: installed and latest version, version history with rollback, update reports, data snapshots and the audit log.
- A written report after every update and rollback: versions, duration, each step, health and service checks, what changed, and the exact error on failure.
- Audit log of who approved, postponed or was refused an update or rollback, and when.
- Release workflow that builds, signs and publishes each tagged version.
- `wrangler.local.json` for settings that belong to one deployment, such as a custom domain.

### Changed
- "Latest version" now means the newest release whose signature this installation could verify.
- The Deploy workflow runs only when started by hand.
- The repository no longer contains the address of any particular deployment. `wrangler.jsonc` publishes to `workers.dev` unless you add your own domain in `wrangler.local.json`.

### Security
- Releases are signed with Ed25519. The dashboard installs a release only if the signature matches the key built into the installation and every file matches its SHA-256 digest.
- Installing, rolling back and restoring data ask for the dashboard password again and share the sign-in lockout.
- The Cloudflare token used for publishing stays in the Worker as a secret and never reaches the browser, the database or the logs.

### Known issues
- A release that adds a Durable Object migration or a new kind of binding cannot be installed from the dashboard; deploy it with `npm run deploy`.
- The dashboard can pause for a few seconds while Cloudflare switches versions.
- New interface text for updates is in English only.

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
